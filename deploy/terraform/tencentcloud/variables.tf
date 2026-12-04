variable "region" {
  description = "Tencent Cloud region."
  type        = string
  default     = "ap-bangkok"
}

variable "name_prefix" {
  description = "Prefix for every resource name. Lowercase letters, digits and hyphens."
  type        = string
  default     = "loopforge-test"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,22}$", var.name_prefix))
    error_message = "Use 2-23 lowercase letters, digits or hyphens, starting with a letter."
  }
}

variable "tags" {
  description = "Extra tags for every resource."
  type        = map(string)
  default     = {}
}

# ---------------------------------------------------------------- access

variable "allowed_cidrs" {
  description = "IPv4 CIDRs allowed to reach HTTPS (443). Nothing else can connect. Example: [\"203.0.113.10/32\"]."
  type        = list(string)

  validation {
    condition = length(var.allowed_cidrs) > 0 && alltrue([
      for cidr in var.allowed_cidrs :
      can(cidrnetmask(cidr)) && tonumber(split("/", cidr)[1]) >= 16
    ])
    error_message = "List at least one IPv4 CIDR, each /16 or narrower (0.0.0.0/0 is refused)."
  }
}

variable "enable_ssh" {
  description = "Open SSH (22) to ssh_allowed_cidrs. Without it, use the console's OrcaTerm or TAT to reach the machine."
  type        = bool
  default     = true
}

variable "ssh_allowed_cidrs" {
  description = "IPv4 CIDRs allowed to reach SSH. Defaults to allowed_cidrs."
  type        = list(string)
  default     = null

  validation {
    condition = var.ssh_allowed_cidrs == null ? true : alltrue([
      for cidr in var.ssh_allowed_cidrs :
      can(cidrnetmask(cidr)) && tonumber(split("/", cidr)[1]) >= 16
    ])
    error_message = "Each SSH CIDR must be IPv4 and /16 or narrower."
  }
}

variable "ssh_public_key" {
  description = "OpenSSH public key for the ubuntu user. Password login is disabled."
  type        = string

  validation {
    condition     = can(regex("^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)) [A-Za-z0-9+/=]+( .*)?$", trimspace(var.ssh_public_key)))
    error_message = "Provide one OpenSSH public key (ssh-ed25519, ssh-rsa or ecdsa)."
  }
}

variable "restrict_egress" {
  description = "Allow outbound traffic only to Tencent Cloud services, DNS, NTP and egress_tcp_ports. Turn off only to debug."
  type        = bool
  default     = true
}

variable "egress_tcp_ports" {
  description = "Outbound TCP ports allowed to the internet when restrict_egress is on: Git over SSH, HTTP and HTTPS by default."
  type        = list(string)
  default     = ["22", "80", "443"]

  validation {
    condition     = length(var.egress_tcp_ports) > 0 && alltrue([for port in var.egress_tcp_ports : can(regex("^[0-9]{1,5}(-[0-9]{1,5})?$", port))])
    error_message = "Use port numbers or ranges such as 443 or 8000-8100."
  }
}

# ---------------------------------------------------------------- machine

variable "instance_type" {
  description = "CVM instance type, for example S5.LARGE8. Empty picks the first type on sale from instance_families with cpu_cores and memory_gb."
  type        = string
  default     = ""
}

variable "instance_families" {
  description = "Instance families to choose from, most preferred first."
  type        = list(string)
  default     = ["S8", "SA5", "S6", "SA4", "S5", "SA3", "SA2"]
}

variable "cpu_cores" {
  description = "vCPUs when instance_type is empty."
  type        = number
  default     = 4
}

variable "memory_gb" {
  description = "Memory in GiB when instance_type is empty."
  type        = number
  default     = 8
}

variable "availability_zone" {
  description = "Availability zone, for example ap-bangkok-2. Empty uses the zone of the chosen instance type."
  type        = string
  default     = ""
}

variable "image_id" {
  description = "CVM image ID. Empty looks up the newest public image matching image_name_regex."
  type        = string
  default     = ""
}

variable "image_name_regex" {
  description = "Public image name to look up when image_id is empty."
  type        = string
  default     = "^Ubuntu Server 24\\.04 LTS 64"
}

variable "disk_type" {
  description = "Cloud disk type for the system and data disks: CLOUD_PREMIUM, CLOUD_BSSD or CLOUD_SSD."
  type        = string
  default     = "CLOUD_PREMIUM"
}

variable "system_disk_size" {
  description = "System disk size in GiB."
  type        = number
  default     = 50
}

variable "data_disk_size" {
  description = "Data disk size in GiB. It holds Docker, MySQL and LoopForge workspaces."
  type        = number
  default     = 100
}

variable "encrypt_disks" {
  description = "Encrypt the system and data disks with KMS. The account must have KMS enabled and the CBS service role authorised."
  type        = bool
  default     = true
}

variable "internet_max_bandwidth_out" {
  description = "Outbound public bandwidth cap in Mbps (billed by traffic)."
  type        = number
  default     = 20
}

variable "vpc_cidr" {
  description = "CIDR of the dedicated VPC."
  type        = string
  default     = "10.80.0.0/16"
}

variable "subnet_cidr" {
  description = "CIDR of the subnet inside the VPC."
  type        = string
  default     = "10.80.1.0/24"
}

# ---------------------------------------------------------------- LoopForge

variable "repository_url" {
  description = "HTTPS URL of the LoopForge repository to install from. Its compose.yaml, scripts and migrations must match loopforge_image."
  type        = string

  validation {
    condition     = can(regex("^https://[^\\s'\"]+$", var.repository_url))
    error_message = "Use an https:// Git URL."
  }
}

variable "git_ref" {
  description = "Branch, tag or full commit SHA to check out."
  type        = string
  default     = "main"

  validation {
    condition     = can(regex("^[A-Za-z0-9._/-]+$", var.git_ref))
    error_message = "Use a branch, tag or commit SHA."
  }
}

variable "loopforge_image" {
  description = "Platform image, for example ghcr.io/<owner>/loopforge:main or :sha-<commit>."
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9.-]+(:[0-9]+)?(/[a-z0-9._-]+)+(:[A-Za-z0-9._-]+|@sha256:[a-f0-9]{64})$", var.loopforge_image))
    error_message = "Use a full image reference with a tag or digest."
  }
}

variable "ghcr_username" {
  description = "GitHub user for pulling a private GHCR image. Leave empty for a public image."
  type        = string
  default     = ""
}

variable "ghcr_token" {
  description = "GitHub token with only read:packages, for a private image. It ends up in Terraform state and the instance's user data; prefer a public image."
  type        = string
  default     = ""
  sensitive   = true
}

variable "admin_login" {
  description = "Login of the administrator account the bootstrap creates. Its random password stays on the machine."
  type        = string
  default     = "admin"

  validation {
    condition     = can(regex("^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$", var.admin_login))
    error_message = "Use 2-64 letters, digits, dots, hyphens or underscores."
  }
}

variable "caddy_image" {
  description = "Caddy image for the HTTPS proxy."
  type        = string
  default     = "caddy:2.11"
}
