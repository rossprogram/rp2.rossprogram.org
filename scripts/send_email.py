#!/usr/bin/env python3
"""Send a personalized email blast via Amazon SES.

Usage:
    send_email.py MAILING_LIST.txt MESSAGE.md [--from ADDR] [--dry-run] [--limit N] [--rate R]

MAILING_LIST.txt has one recipient per line: `Firstname Lastname <email@x>`.
Blank lines and lines starting with `#` are ignored.

MESSAGE.md starts with `Subject: ...` on the first line; the rest is Markdown.
The tokens FIRSTNAME and LASTNAME (word-boundary matches) are replaced with
each recipient's names in both the subject and the body before rendering.
"""

import argparse
import re
import sys
import time
from dataclasses import dataclass
from pathlib import Path

import boto3
import markdown as md
from botocore.exceptions import BotoCoreError, ClientError


RECIP_RE = re.compile(r"^\s*(\S+)\s+(\S+.*?)\s+<([^>]+)>\s*$")


@dataclass
class Recipient:
    first: str
    last: str
    email: str


def parse_recipients(path: Path) -> list[Recipient]:
    out: list[Recipient] = []
    for i, raw in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        m = RECIP_RE.match(line)
        if not m:
            print(f"line {i}: could not parse: {raw!r}", file=sys.stderr)
            continue
        out.append(Recipient(first=m.group(1), last=m.group(2), email=m.group(3)))
    return out


def parse_message(path: Path) -> tuple[str, str]:
    text = path.read_text(encoding="utf-8")
    lines = text.splitlines()
    if not lines or not lines[0].lower().startswith("subject:"):
        raise SystemExit("message file must begin with 'Subject: ...' on line 1")
    subject = lines[0].split(":", 1)[1].strip()
    body = "\n".join(lines[1:]).lstrip("\n")
    return subject, body


HTML_TEMPLATE = """<!doctype html>
<html><head><meta charset="utf-8">
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
          font-size: 15px; line-height: 1.55; color: #0F1F17; max-width: 640px;
          margin: 0 auto; padding: 24px; }}
  a {{ color: #14532D; }}
  h1, h2, h3 {{ font-family: Georgia, serif; }}
  blockquote {{ border-left: 3px solid #D4DCD5; margin: 0; padding-left: 12px; color: #4E5D54; }}
  pre {{ background: #F4F7F2; padding: 10px; overflow-x: auto; }}
  code {{ font-family: ui-monospace, monospace; }}
  hr {{ border: 0; border-top: 1px solid #D4DCD5; margin: 24px 0; }}
</style>
</head><body>
{body}
</body></html>
"""


def personalize(text: str, first: str, last: str) -> str:
    text = re.sub(r"\bFIRSTNAME\b", first, text)
    text = re.sub(r"\bLASTNAME\b", last, text)
    return text


def render_html(md_body: str) -> str:
    html_body = md.markdown(md_body, extensions=["extra", "sane_lists", "nl2br"])
    return HTML_TEMPLATE.format(body=html_body)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("mailing_list", type=Path)
    ap.add_argument("message", type=Path)
    ap.add_argument("--from", dest="from_addr", default="noreply@rossprogram.org")
    ap.add_argument("--region", default="us-east-1")
    ap.add_argument("--dry-run", action="store_true", help="print what would be sent, do not call SES")
    ap.add_argument("--limit", type=int, help="stop after N recipients (testing)")
    ap.add_argument("--rate", type=float, default=5.0, help="max sends per second (default 5)")
    args = ap.parse_args()

    recipients = parse_recipients(args.mailing_list)
    if args.limit:
        recipients = recipients[: args.limit]
    subject_tpl, body_tpl = parse_message(args.message)

    print(f"Sending to {len(recipients)} recipient(s) from {args.from_addr} (region {args.region})")
    if args.dry_run:
        print("--- DRY RUN ---")

    ses = None if args.dry_run else boto3.client("ses", region_name=args.region)
    interval = 1.0 / args.rate if args.rate > 0 else 0.0

    sent = 0
    failed = 0
    for r in recipients:
        subject = personalize(subject_tpl, r.first, r.last)
        body_md = personalize(body_tpl, r.first, r.last)
        html = render_html(body_md)
        text = body_md
        target = f"{r.first} {r.last} <{r.email}>"

        if args.dry_run:
            print(f"[dry-run] {target} :: {subject}")
            sent += 1
            continue

        try:
            ses.send_email(
                Source=args.from_addr,
                Destination={"ToAddresses": [target]},
                Message={
                    "Subject": {"Data": subject, "Charset": "UTF-8"},
                    "Body": {
                        "Text": {"Data": text, "Charset": "UTF-8"},
                        "Html": {"Data": html, "Charset": "UTF-8"},
                    },
                },
            )
            sent += 1
            print(f"sent {target}")
        except (BotoCoreError, ClientError) as exc:
            failed += 1
            print(f"FAILED {target}: {exc}", file=sys.stderr)

        if interval > 0:
            time.sleep(interval)

    print(f"done: sent={sent} failed={failed}")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
