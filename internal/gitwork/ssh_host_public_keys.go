package gitwork

import (
	"fmt"
	"strings"

	"golang.org/x/crypto/ssh"
)

const (
	MaxSSHHostPublicKeyBytes = 16 << 10
	maxSSHHostPublicKeys     = 8
)

// NormalizeSSHHostPublicKeys accepts OpenSSH public keys, one per line. Strip
// comments so that only the key type and blob reach known_hosts.
func NormalizeSSHHostPublicKeys(input string) (string, []string, error) {
	if len(input) > MaxSSHHostPublicKeyBytes {
		return "", nil, fmt.Errorf("SSH host public keys cannot exceed 16 KiB")
	}
	var publicKeys strings.Builder
	var fingerprints []string
	seen := make(map[string]bool)
	for line := range strings.SplitSeq(input, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		key, _, options, _, err := ssh.ParseAuthorizedKey([]byte(line))
		if err != nil || len(options) != 0 || strings.Fields(line)[0] != key.Type() {
			return "", nil, fmt.Errorf("enter host public keys in OpenSSH format, one per line, for example starting with ssh-ed25519")
		}
		if _, certificate := key.(*ssh.Certificate); certificate {
			return "", nil, fmt.Errorf("enter the server host public key")
		}
		fingerprint := ssh.FingerprintSHA256(key)
		if seen[fingerprint] {
			continue
		}
		seen[fingerprint] = true
		publicKeys.Write(ssh.MarshalAuthorizedKey(key))
		fingerprints = append(fingerprints, fingerprint)
		if len(fingerprints) > maxSSHHostPublicKeys {
			return "", nil, fmt.Errorf("each SSH host can have at most %d public keys", maxSSHHostPublicKeys)
		}
	}
	if len(fingerprints) == 0 {
		return "", nil, fmt.Errorf("enter an SSH host public key")
	}
	return strings.TrimSpace(publicKeys.String()), fingerprints, nil
}
