locals {
  public_ip = tencentcloud_instance.this.public_ip
  ssh       = "ssh ubuntu@${tencentcloud_instance.this.public_ip}"
}

output "url" {
  description = "LoopForge address. The certificate comes from the instance's own CA, so trust ca_certificate_command's file or accept the browser warning."
  value       = "https://${local.public_ip}"
}

output "public_ip" {
  description = "Public IP of the instance."
  value       = local.public_ip
}

output "instance_id" {
  description = "CVM instance ID."
  value       = tencentcloud_instance.this.id
}

output "instance_type" {
  description = "Chosen instance type and zone."
  value       = "${local.instance_type} in ${local.availability_zone}"
}

output "admin_login" {
  description = "Administrator login created by the bootstrap."
  value       = var.admin_login
}

output "ssh_command" {
  description = "SSH into the instance (key only, from ssh_allowed_cidrs)."
  value       = var.enable_ssh ? local.ssh : "SSH is closed; use OrcaTerm or TAT in the Tencent Cloud console"
}

output "bootstrap_status_command" {
  description = "Follow the first-boot install (about 10 minutes)."
  value       = "${local.ssh} sudo tail -f /var/log/loopforge-bootstrap.log"
}

output "admin_password_command" {
  description = "Read the administrator's generated password."
  value       = "${local.ssh} sudo cat /root/loopforge-admin-password"
}

output "ca_certificate_command" {
  description = "Save the instance CA certificate to trust it in your browser or OS."
  value       = "${local.ssh} sudo docker exec loopforge-https cat /data/caddy/pki/authorities/local/root.crt > loopforge-test-ca.crt"
}
