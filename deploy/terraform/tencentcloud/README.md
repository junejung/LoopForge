# LoopForge test instance on Tencent Cloud

This Terraform creates one CVM that installs LoopForge with `./start.sh` on first boot, for testing a published image. It is locked down so that only the addresses you list can reach it.

## What it creates

- A dedicated VPC, subnet and security group.
- A key pair holding your SSH public key.
- One pay-as-you-go CVM. By default it has 4 vCPU and 8 GiB, which the deployment guide suggests when Docker sandboxes and Chromium share the host. It runs Ubuntu Server 24.04, with a 50 GiB system disk and a 100 GiB data disk.

Nothing here holds account-specific values. Your settings go in `terraform.tfvars`, which git ignores.

## Security model

| Layer | What is enforced |
|---|---|
| Inbound | Only TCP 443 from `allowed_cidrs`, plus TCP 22 from `ssh_allowed_cidrs` when SSH is enabled. Everything else is dropped. Each CIDR must be /16 or narrower, and `0.0.0.0/0` is refused. |
| Outbound | Tencent Cloud link-local services (169.254.0.0/16), DNS, NTP and `egress_tcp_ports` (22, 80, 443). Everything else is dropped. |
| Transport | Caddy terminates HTTPS on 443 with its own certificate authority and proxies to the platform. The platform listens only on 127.0.0.1:8090, and MySQL stays on loopback as usual. Cookies are HTTPS-only. |
| Accounts | Sign-up is off (`AGENTFLOW_ALLOW_SIGNUP=false`). The bootstrap creates the administrator with a random password before the proxy opens, so the first-account setup page is never reachable. |
| Host | SSH accepts keys only: no passwords and no root login. fail2ban, automatic security updates and hardened kernel network settings are on. The host security agent and the monitoring and TAT agents stay enabled. |
| Containers | Containers cannot reach the metadata service. The instance has no CAM role, so the service holds no cloud credentials anyway. |
| Data | System and data disks are encrypted with KMS. Docker, MySQL and the workspaces live on the data disk. |
| Secrets | Secrets are generated on the instance and stored in root-only files. None of them are in Terraform state, except a GHCR token if you choose to set one. |

## Before you start

1. **Terraform:** install Terraform 1.5 or later.
2. **API key:** create a Tencent Cloud API key for a CAM user that can manage CVM, VPC and CBS. Then export it:
   ```bash
   export TENCENTCLOUD_SECRET_ID=...
   export TENCENTCLOUD_SECRET_KEY=...
   ```
3. **Disk encryption:** enable Key Management Service (KMS) in the console, and authorise the CBS service role when the console asks. If your account cannot use encryption, set `encrypt_disks = false`.
4. **Image access:** make the GHCR image readable. Either set the package to public (GitHub → Packages → loopforge → Package settings → Change visibility), or set `ghcr_username` and a `ghcr_token` limited to `read:packages`. That token ends up in Terraform state and in the instance's user data.

## Use

```bash
cd deploy/terraform/tencentcloud
cp terraform.tfvars.example terraform.tfvars   # edit allowed_cidrs, ssh_public_key, image
terraform init
terraform plan
terraform apply
```

The first boot takes about 10 minutes. Then:

```bash
terraform output url                          # https://<public ip>
$(terraform output -raw bootstrap_status_command)
$(terraform output -raw admin_password_command)
```

1. **Sign in:** open the URL and sign in as `admin` (or your `admin_login`) with that password.
2. **Certificate:** the certificate is issued by the instance's own CA. Accept the browser warning, or trust the file that `ca_certificate_command` saves.
3. **Teammates:** add accounts under **Platform administration → Member accounts**.

To change who can connect, edit `allowed_cidrs` and run `terraform apply` again. This updates only the security group.

## Day-to-day

- **Logs:** run `sudo docker compose logs -f platform` in `/opt/loopforge` on the instance.
- **Image update:** for a mutable tag such as `:main`, run `cd /opt/loopforge && sudo LOOPFORGE_PULL_POLICY=always ./start.sh pull`.
- **Bootstrap failure:** a failed bootstrap leaves `/etc/loopforge/bootstrap-failed`. The log is at `/var/log/loopforge-bootstrap.log`. Fix the cause, then run `sudo /usr/local/sbin/loopforge-bootstrap`.
- **Blocked outbound connections:** if a workflow needs another outbound port, add it to `egress_tcp_ports`.
- **Remove everything:** run `terraform destroy`. The data disk is deleted with the instance.

## Cost

The instance, its disks and outbound traffic are billed by the hour while they exist. Destroy the stack when you are done testing.
