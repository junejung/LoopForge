# A single CVM running LoopForge for testing. Deny by default: only HTTPS from
# allowed_cidrs (and SSH, when enabled) can connect, outbound traffic is
# limited to what the install and the platform need, and the platform itself
# listens on loopback behind Caddy.

locals {
  name      = var.name_prefix
  key_name  = substr(replace(var.name_prefix, "-", "_"), 0, 25)
  ssh_cidrs = var.enable_ssh ? (var.ssh_allowed_cidrs != null ? var.ssh_allowed_cidrs : var.allowed_cidrs) : []
  tags      = merge({ app = "loopforge", purpose = "test", managed-by = "terraform" }, var.tags)
}

# ---------------------------------------------------------------- placement

data "tencentcloud_instance_types" "offered" {
  availability_zone = var.availability_zone != "" ? var.availability_zone : null
  exclude_sold_out  = true
  cpu_core_count    = var.instance_type == "" ? var.cpu_cores : null
  memory_size       = var.instance_type == "" ? var.memory_gb : null

  filter {
    name   = var.instance_type == "" ? "instance-family" : "instance-type"
    values = var.instance_type == "" ? var.instance_families : [var.instance_type]
  }

  filter {
    name   = "instance-charge-type"
    values = ["POSTPAID_BY_HOUR"]
  }
}

locals {
  offered = data.tencentcloud_instance_types.offered.instance_types
  # Keep the order of var.instance_families.
  ranked            = flatten([for family in var.instance_families : [for t in local.offered : t if t.family == family]])
  chosen            = length(local.ranked) > 0 ? local.ranked[0] : try(local.offered[0], null)
  instance_type     = try(local.chosen.instance_type, "")
  availability_zone = try(local.chosen.availability_zone, "")
}

data "tencentcloud_images" "ubuntu" {
  count            = var.image_id == "" ? 1 : 0
  image_type       = ["PUBLIC_IMAGE"]
  image_name_regex = var.image_name_regex
  instance_type    = local.instance_type != "" ? local.instance_type : null
}

locals {
  image_id = var.image_id != "" ? var.image_id : try(data.tencentcloud_images.ubuntu[0].images[0].image_id, "")
}

# ---------------------------------------------------------------- network

resource "tencentcloud_vpc" "this" {
  name       = "${local.name}-vpc"
  cidr_block = var.vpc_cidr
  tags       = local.tags
}

resource "tencentcloud_subnet" "this" {
  name              = "${local.name}-subnet"
  vpc_id            = tencentcloud_vpc.this.id
  cidr_block        = var.subnet_cidr
  availability_zone = local.availability_zone
  tags              = local.tags

  lifecycle {
    precondition {
      condition     = local.instance_type != ""
      error_message = "No instance type on sale matches: widen instance_families, change cpu_cores/memory_gb or availability_zone, or set instance_type."
    }
  }
}

resource "tencentcloud_security_group" "this" {
  name        = "${local.name}-sg"
  description = "LoopForge test instance: HTTPS and SSH from the allow list only"
  tags        = local.tags
}

locals {
  # Rules apply in this order. Tencent Cloud security groups are stateful, so
  # replies to allowed inbound connections are not affected by these.
  egress_rules = var.restrict_egress ? [
    { action = "ACCEPT", protocol = "ALL", port = null, cidr = "169.254.0.0/16", description = "Tencent Cloud metadata, mirrors, monitoring and host security" },
    { action = "ACCEPT", protocol = "UDP", port = "53", cidr = "0.0.0.0/0", description = "DNS" },
    { action = "ACCEPT", protocol = "TCP", port = "53", cidr = "0.0.0.0/0", description = "DNS over TCP" },
    { action = "ACCEPT", protocol = "UDP", port = "123", cidr = "0.0.0.0/0", description = "NTP" },
    { action = "ACCEPT", protocol = "TCP", port = join(",", var.egress_tcp_ports), cidr = "0.0.0.0/0", description = "Registries, package mirrors, Git and model APIs" },
    { action = "DROP", protocol = "ALL", port = null, cidr = "0.0.0.0/0", description = "Deny all other outbound traffic" },
    ] : [
    { action = "ACCEPT", protocol = "ALL", port = null, cidr = "0.0.0.0/0", description = "Allow all outbound traffic" },
  ]
}

resource "tencentcloud_security_group_rule_set" "this" {
  security_group_id = tencentcloud_security_group.this.id

  dynamic "ingress" {
    for_each = var.allowed_cidrs
    content {
      action      = "ACCEPT"
      protocol    = "TCP"
      port        = "443"
      cidr_block  = ingress.value
      description = "HTTPS from the allow list"
    }
  }

  dynamic "ingress" {
    for_each = local.ssh_cidrs
    content {
      action      = "ACCEPT"
      protocol    = "TCP"
      port        = "22"
      cidr_block  = ingress.value
      description = "SSH from the allow list"
    }
  }

  ingress {
    action      = "DROP"
    protocol    = "ALL"
    cidr_block  = "0.0.0.0/0"
    description = "Deny all other inbound traffic"
  }

  dynamic "egress" {
    for_each = local.egress_rules
    content {
      action      = egress.value.action
      protocol    = egress.value.protocol
      port        = egress.value.port
      cidr_block  = egress.value.cidr
      description = egress.value.description
    }
  }
}

# ---------------------------------------------------------------- instance

resource "tencentcloud_key_pair" "this" {
  key_name   = local.key_name
  public_key = trimspace(var.ssh_public_key)
  tags       = local.tags
}

resource "tencentcloud_instance" "this" {
  instance_name        = local.name
  hostname             = local.name
  availability_zone    = local.availability_zone
  instance_type        = local.instance_type
  image_id             = local.image_id
  instance_charge_type = "POSTPAID_BY_HOUR"

  vpc_id                  = tencentcloud_vpc.this.id
  subnet_id               = tencentcloud_subnet.this.id
  orderly_security_groups = [tencentcloud_security_group.this.id]

  allocate_public_ip         = true
  internet_charge_type       = "TRAFFIC_POSTPAID_BY_HOUR"
  internet_max_bandwidth_out = var.internet_max_bandwidth_out

  # Key-only login; no CAM role, so the metadata service holds no credentials.
  key_ids = [tencentcloud_key_pair.this.id]

  system_disk_type    = var.disk_type
  system_disk_size    = var.system_disk_size
  system_disk_encrypt = var.encrypt_disks

  data_disks {
    data_disk_type       = var.disk_type
    data_disk_size       = var.data_disk_size
    encrypt              = var.encrypt_disks
    delete_with_instance = true
  }

  # Keep the host security, monitoring and automation (TAT) agents.
  disable_security_service   = false
  disable_monitor_service    = false
  disable_automation_service = false

  user_data_raw = templatefile("${path.module}/bootstrap.sh.tftpl", {
    repository_url  = base64encode(var.repository_url)
    git_ref         = base64encode(var.git_ref)
    loopforge_image = base64encode(var.loopforge_image)
    ghcr_username   = base64encode(var.ghcr_username)
    ghcr_token      = base64encode(var.ghcr_token)
    admin_login     = base64encode(var.admin_login)
    caddy_image     = base64encode(var.caddy_image)
  })
  # A changed bootstrap only takes effect on a new machine.
  user_data_replace_on_change = true

  tags = local.tags

  # The security group rules must exist before the machine boots: without them
  # the bootstrap has no outbound access.
  depends_on = [tencentcloud_security_group_rule_set.this]

  lifecycle {
    # A newer public image must not replace a running test machine.
    ignore_changes = [image_id]

    precondition {
      condition     = local.image_id != ""
      error_message = "No public image matches image_name_regex for this instance type. Set image_id or adjust the regex."
    }
    precondition {
      condition     = var.ghcr_token == "" || var.ghcr_username != ""
      error_message = "Set ghcr_username together with ghcr_token."
    }
  }
}
