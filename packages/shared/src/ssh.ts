export interface SshHost {
  name: string
  host: string
  port: number
  username: string
}

export interface SshHostList {
  enabled: boolean
  hosts: SshHost[]
}
