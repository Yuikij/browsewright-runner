import { execFile } from "node:child_process"
import { access, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

const ID_EBML = 0x1a45dfa3
const ID_SEGMENT = 0x18538067
const ID_INFO = 0x1549a966
const ID_TRACKS = 0x1654ae6b
const ID_TRACK_ENTRY = 0xae
const ID_TRACK_UID = 0x73c5
const ID_CLUSTER = 0x1f43b675
const ID_TIMECODE = 0xe7
const ID_SIMPLE_BLOCK = 0xa3
const ID_BLOCK_GROUP = 0xa0
const ID_BLOCK = 0xa1
const ID_TIMECODE_SCALE = 0x2ad7b1
const ID_DURATION = 0x4489

const UNKNOWN_VINT_MAX = 0x00ffffffffffffff
const DEFAULT_TIMECODE_SCALE = 1_000_000 // 1ms
const FRAME_DURATION_NS = 40_000_000 // 25fps => 40ms

interface EbmlElement {
  id: number
  start: number
  dataStart: number
  dataEnd: number
  sizeLen: number
}

const readVint = (buf: Buffer, offset: number, isId: boolean): { val: number; len: number } | null => {
  if (offset >= buf.length) return null
  const first = buf[offset]
  if (first === 0) return null
  let len = 1
  while (len <= 8 && (first & (0x80 >> (len - 1))) === 0) {
    len += 1
  }
  if (len > 8 || offset + len > buf.length) return null
  let val = isId ? first : first & ((1 << (8 - len)) - 1)
  for (let i = 1; i < len; i += 1) {
    val = val * 256 + buf[offset + i]
  }
  return { val, len }
}

const encodeDataSize = (val: number, fixedLen?: number): Buffer => {
  let len = fixedLen ?? 1
  if (!fixedLen) {
    while (len < 8 && val >= Math.pow(2, 7 * len) - 1) {
      len += 1
    }
  }
  const out = Buffer.alloc(len)
  let remaining = val
  for (let i = len - 1; i >= 0; i -= 1) {
    out[i] = remaining & 0xff
    remaining = Math.floor(remaining / 256)
  }
  out[0] |= 0x80 >> (len - 1)
  return out
}

const encodeId = (id: number): Buffer => {
  const bytes: number[] = []
  let v = id
  while (v > 0) {
    bytes.unshift(v & 0xff)
    v = Math.floor(v / 256)
  }
  return Buffer.from(bytes)
}

const encodeUint = (val: number): Buffer => {
  if (val <= 0) return Buffer.from([0])
  const bytes: number[] = []
  let v = Math.round(val)
  while (v > 0) {
    bytes.unshift(v & 0xff)
    v = Math.floor(v / 256)
  }
  return Buffer.from(bytes)
}

const readUint = (buf: Buffer, start: number, end: number): number => {
  let val = 0
  for (let i = start; i < end; i += 1) {
    val = val * 256 + buf[i]
  }
  return val
}

const parseChildren = (buf: Buffer, start: number, end: number): EbmlElement[] => {
  const out: EbmlElement[] = []
  let pos = start
  while (pos < end) {
    const id = readVint(buf, pos, true)
    if (!id) break
    const size = readVint(buf, pos + id.len, false)
    if (!size) break
    const dataStart = pos + id.len + size.len
    if (dataStart > end) break
    const isUnknown = size.len === 8 && size.val === UNKNOWN_VINT_MAX
    const dataEnd = isUnknown ? end : Math.min(end, dataStart + size.val)
    out.push({ id: id.val, start: pos, dataStart, dataEnd, sizeLen: size.len })
    if (dataEnd <= pos) break
    pos = dataEnd
  }
  return out
}

const getClusterStats = (buf: Buffer, cluster: EbmlElement) => {
  const kids = parseChildren(buf, cluster.dataStart, cluster.dataEnd)
  let timecode = 0
  let maxRel = 0
  for (const k of kids) {
    if (k.id === ID_TIMECODE) {
      timecode = readUint(buf, k.dataStart, k.dataEnd)
    } else if (k.id === ID_SIMPLE_BLOCK) {
      const track = readVint(buf, k.dataStart, false)
      if (track && k.dataStart + track.len + 2 <= k.dataEnd) {
        const rel = buf.readInt16BE(k.dataStart + track.len)
        if (rel > maxRel) maxRel = rel
      }
    } else if (k.id === ID_BLOCK_GROUP) {
      const blockKids = parseChildren(buf, k.dataStart, k.dataEnd)
      for (const bk of blockKids) {
        if (bk.id === ID_BLOCK) {
          const track = readVint(buf, bk.dataStart, false)
          if (track && bk.dataStart + track.len + 2 <= bk.dataEnd) {
            const rel = buf.readInt16BE(bk.dataStart + track.len)
            if (rel > maxRel) maxRel = rel
          }
        }
      }
    }
  }
  return { timecode, endTimecode: timecode + maxRel, kids }
}

const shiftCluster = (buf: Buffer, cluster: EbmlElement, delta: number): Buffer => {
  const { timecode, kids } = getClusterStats(buf, cluster)
  const parts: Buffer[] = []
  let hasTimecode = false
  for (const k of kids) {
    if (k.id === ID_TIMECODE) {
      hasTimecode = true
      const tcBytes = encodeUint(timecode + delta)
      parts.push(Buffer.from([ID_TIMECODE]), encodeDataSize(tcBytes.length), tcBytes)
    } else {
      parts.push(buf.subarray(k.start, k.dataEnd))
    }
  }
  if (!hasTimecode) {
    const tcBytes = encodeUint(delta)
    parts.unshift(Buffer.from([ID_TIMECODE]), encodeDataSize(tcBytes.length), tcBytes)
  }
  const payload = Buffer.concat(parts)
  return Buffer.concat([encodeId(ID_CLUSTER), encodeDataSize(payload.length), payload])
}

const rebuildInfoWithDuration = (buf: Buffer, info: EbmlElement, durationTicks: number): Buffer => {
  const kids = parseChildren(buf, info.dataStart, info.dataEnd)
  const parts: Buffer[] = []
  let wroteDuration = false
  const durBytes = Buffer.alloc(8)
  durBytes.writeDoubleBE(durationTicks, 0)
  for (const k of kids) {
    if (k.id === ID_DURATION) {
      if (!wroteDuration) {
        parts.push(encodeId(ID_DURATION), encodeDataSize(durBytes.length), durBytes)
        wroteDuration = true
      }
    } else {
      parts.push(buf.subarray(k.start, k.dataEnd))
    }
  }
  if (!wroteDuration) {
    parts.push(encodeId(ID_DURATION), encodeDataSize(durBytes.length), durBytes)
  }
  const payload = Buffer.concat(parts)
  return Buffer.concat([encodeId(ID_INFO), encodeDataSize(payload.length), payload])
}

const extractTimecodeScale = (buf: Buffer, info: EbmlElement): number => {
  const kids = parseChildren(buf, info.dataStart, info.dataEnd)
  const scaleEl = kids.find((k) => k.id === ID_TIMECODE_SCALE)
  if (!scaleEl) return DEFAULT_TIMECODE_SCALE
  const scale = readUint(buf, scaleEl.dataStart, scaleEl.dataEnd)
  return scale > 0 ? scale : DEFAULT_TIMECODE_SCALE
}

const findFfmpegBinary = async (): Promise<string | null> => {
  const envCandidates = [process.env.PLAYWRIGHT_FFMPEG_PATH, process.env.FFMPEG_PATH].filter(
    (v): v is string => Boolean(v && v.trim()),
  )
  for (const candidate of envCandidates) {
    try {
      await access(candidate)
      return candidate
    } catch {
      // keep looking
    }
  }

  const cacheRoots: string[] = []
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) {
    cacheRoots.push(process.env.PLAYWRIGHT_BROWSERS_PATH)
  }
  const home = homedir()
  if (home) {
    cacheRoots.push(join(home, ".cache", "ms-playwright"))
    cacheRoots.push(join(home, "Library", "Caches", "ms-playwright"))
  }
  if (process.env.LOCALAPPDATA) {
    cacheRoots.push(join(process.env.LOCALAPPDATA, "ms-playwright"))
  }

  const binaryNames = ["ffmpeg-linux", "ffmpeg-mac", "ffmpeg-win64.exe", "ffmpeg-win32.exe", "ffmpeg"]
  for (const root of cacheRoots) {
    const entries = await readdir(root).catch(() => [] as string[])
    const ffmpegDirs = entries
      .filter((name) => name.startsWith("ffmpeg-"))
      .sort()
      .reverse()
    for (const dir of ffmpegDirs) {
      for (const binName of binaryNames) {
        const candidate = join(root, dir, binName)
        try {
          await access(candidate)
          return candidate
        } catch {
          // continue
        }
      }
    }
  }

  return "ffmpeg"
}

interface ParsedWebm {
  buf: Buffer
  ebml: EbmlElement
  info: EbmlElement
  tracks: EbmlElement
  clusters: EbmlElement[]
}

const normalizeTracksForCompare = (buf: Buffer, tracks: EbmlElement): Buffer => {
  const entries = parseChildren(buf, tracks.dataStart, tracks.dataEnd)
  const parts: Buffer[] = []
  for (const entry of entries) {
    if (entry.id !== ID_TRACK_ENTRY) {
      parts.push(buf.subarray(entry.start, entry.dataEnd))
      continue
    }
    const kids = parseChildren(buf, entry.dataStart, entry.dataEnd).filter((k) => k.id !== ID_TRACK_UID)
    const entryPayload = Buffer.concat(kids.map((k) => buf.subarray(k.start, k.dataEnd)))
    parts.push(encodeId(ID_TRACK_ENTRY), encodeDataSize(entryPayload.length), entryPayload)
  }
  return Buffer.concat(parts)
}

const parseWebm = (buf: Buffer): ParsedWebm | null => {
  if (buf.length < 16) return null
  const top = parseChildren(buf, 0, buf.length)
  const ebml = top.find((el) => el.id === ID_EBML)
  const seg = top.find((el) => el.id === ID_SEGMENT)
  if (!ebml || !seg) return null
  const segKids = parseChildren(buf, seg.dataStart, seg.dataEnd)
  const info = segKids.find((el) => el.id === ID_INFO)
  const tracks = segKids.find((el) => el.id === ID_TRACKS)
  const clusters = segKids.filter((el) => el.id === ID_CLUSTER)
  if (!info || !tracks || clusters.length === 0) return null
  return { buf, ebml, info, tracks, clusters }
}

/**
 * Losslessly concatenates multiple Playwright WebM recordings (from multiple tabs
 * within the same BrowserContext) into a single playable WebM file without re-encoding.
 * Returns true if the merged output was created successfully, false if skipped or failed.
 */
export const mergeWebmVideos = async (inputPaths: string[], outputPath: string): Promise<boolean> => {
  const tmpPath = `${outputPath}.tmp.webm`
  try {
    const parsed: ParsedWebm[] = []
    for (const inputPath of inputPaths) {
      const buf = await readFile(inputPath).catch(() => null)
      if (!buf || buf.length === 0) continue
      const item = parseWebm(buf)
      if (item) parsed.push(item)
    }

    if (parsed.length < 2) {
      return false
    }

    const base = parsed[0]
    const baseTracksSig = normalizeTracksForCompare(base.buf, base.tracks)
    for (let i = 1; i < parsed.length; i += 1) {
      const tracksSig = normalizeTracksForCompare(parsed[i].buf, parsed[i].tracks)
      if (!baseTracksSig.equals(tracksSig)) {
        return false
      }
    }

    const timecodeScale = extractTimecodeScale(base.buf, base.info)
    const frameStep = Math.max(1, Math.round(FRAME_DURATION_NS / timecodeScale))

    const clusterParts: Buffer[] = []
    let offsetTicks = 0
    for (const item of parsed) {
      let maxEnd = 0
      for (const cluster of item.clusters) {
        const stats = getClusterStats(item.buf, cluster)
        if (stats.endTimecode > maxEnd) maxEnd = stats.endTimecode
        clusterParts.push(
          offsetTicks === 0 ? item.buf.subarray(cluster.start, cluster.dataEnd) : shiftCluster(item.buf, cluster, offsetTicks),
        )
      }
      offsetTicks += maxEnd + frameStep
    }

    const totalDurationTicks = Math.max(0, offsetTicks - frameStep)
    const infoBytes = rebuildInfoWithDuration(base.buf, base.info, totalDurationTicks)
    const tracksElBytes = base.buf.subarray(base.tracks.start, base.tracks.dataEnd)
    const segPayload = Buffer.concat([infoBytes, tracksElBytes, ...clusterParts])
    const stitched = Buffer.concat([
      base.buf.subarray(base.ebml.start, base.ebml.dataEnd),
      encodeId(ID_SEGMENT),
      encodeDataSize(segPayload.length, 8),
      segPayload,
    ])

    await writeFile(tmpPath, stitched)

    const ffmpeg = await findFfmpegBinary()
    if (ffmpeg) {
      try {
        await execFileAsync(ffmpeg, ["-y", "-i", tmpPath, "-c", "copy", outputPath], { timeout: 30_000 })
        await unlink(tmpPath).catch(() => undefined)
        return true
      } catch {
        // Fall back to stitched buffer (already has valid Info/Duration/Tracks/Clusters)
      }
    }

    await rename(tmpPath, outputPath)
    return true
  } catch {
    await unlink(tmpPath).catch(() => undefined)
    await unlink(outputPath).catch(() => undefined)
    return false
  }
}
