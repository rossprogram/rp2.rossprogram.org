# send_email.py

A small tool for sending personalized email blasts through Amazon SES.
Runs on `rp2.rossprogram.org` as the `email` user.

## Where it lives

- Script: `/home/email/send_email.py`
- Python + deps: `/home/email/venv/` (boto3, markdown)

The script's shebang points at the venv's Python, so you invoke it
directly — no need to activate anything.

## Logging in

From a machine with the `email` private key:

```bash
ssh -i ~/.ssh/rp2-email email@rp2.rossprogram.org
```

## Inputs

The tool takes two files.

### 1. Mailing list (`.txt`)

One recipient per line, in the form:

```
Firstname Lastname <email@example.com>
```

- Blank lines are ignored.
- Lines starting with `#` are treated as comments and ignored.
- Multi-word last names work: `Jane van der Berg <jane@example.com>`
  parses as first=`Jane`, last=`van der Berg`.
- Lines that don't parse are skipped with a warning on stderr.

Example (`list.txt`):

```
# Fall 2026 applicants — priority round
Ada Lovelace <ada@example.org>
Alan Turing <alan@example.org>
Jane van der Berg <jane@example.org>
```

### 2. Message (`.md`)

Markdown, with the first line being the subject:

```
Subject: Welcome to RP2, FIRSTNAME

Hi FIRSTNAME,

Thanks for applying! We've received your materials under the name
FIRSTNAME LASTNAME and will follow up with next steps soon.

- Point one
- Point two

— The Ross team
```

The tokens `FIRSTNAME` and `LASTNAME` (matched on word boundaries, so
`FIRSTNAMES` won't be touched) are replaced with each recipient's names
in both the subject and the body before rendering.

Markdown is converted to HTML with the `extra`, `sane_lists`, and
`nl2br` extensions. Each email is sent as multipart with both an HTML
and a plain-text alternative; the plain-text part is the raw markdown
(after personalization).

## Usage

Basic send:

```bash
./send_email.py list.txt message.md
```

### Options

| Flag | Default | Purpose |
|---|---|---|
| `--from ADDR` | `noreply@rossprogram.org` | Envelope sender. Must be a verified SES identity. |
| `--region NAME` | `us-east-1` | SES region. |
| `--dry-run` | off | Print what would be sent, don't call SES. |
| `--limit N` | (none) | Stop after N recipients. Handy for a first-recipient test. |
| `--rate R` | `5.0` | Max sends per second. Set lower if SES throttles you. |

### Recommended flow

1. **Dry-run** the whole list to check parsing and personalization:
   ```bash
   ./send_email.py list.txt message.md --dry-run
   ```
2. **Send to yourself first** by putting your own name at the top of
   `list.txt` and using `--limit 1`:
   ```bash
   ./send_email.py list.txt message.md --limit 1
   ```
3. **Send for real**:
   ```bash
   ./send_email.py list.txt message.md
   ```

## Authentication

The script does not read any AWS credentials from disk. `boto3` picks
up temporary credentials from the EC2 instance metadata service (IMDS),
which is granted SES send permission in `us-east-1` by the instance's
IAM role. This means:

- You do not need to `aws configure` anything.
- The script only works on this host (or on any host with equivalent
  SES credentials in the environment).
- Anyone with shell access to this host and read on the metadata
  endpoint can send mail as one of the verified identities.

## Output

For each recipient the script prints one line to stdout:

```
sent Ada Lovelace <ada@example.org>
```

Failures go to stderr with the SES error:

```
FAILED Alan Turing <alan@example.org>: Email address is not verified.
```

At the end it prints a summary and exits non-zero if there were any
failures:

```
done: sent=42 failed=1
```

## Common problems

- **`MessageRejected: Email address is not verified.`**
  SES is either still in sandbox mode in this region, or the sender
  address (`--from`) isn't verified. Verify the identity in the SES
  console, or request production access.
- **`SignatureDoesNotMatch` / `AccessDenied`.**
  The instance role doesn't have `ses:SendEmail` in this region.
  Check the policy attached to the instance profile.
- **Only some recipients received the mail.**
  Check stderr for `FAILED` lines. A common cause is a malformed
  address on that row of `list.txt`.
- **Send rate is too high.**
  Lower `--rate` (e.g. `--rate 1`). SES's per-account send rate starts
  low and grows with reputation.
