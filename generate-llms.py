#!/usr/bin/env python3
"""
generate-llms.py — Helper script to generate llms.txt and llms-full.txt
for any Hugo blog.

Usage:
    python3 scripts/generate-llms.py

This script is a guided template. Fill in your site details in the
CONFIGURATION section below, then run it to produce the two files
that the MCP server will serve.

Alternatively, you can write llms.txt and llms-full.txt by hand
following the format described in the README.
"""

import os
from datetime import datetime

# ─── CONFIGURATION ────────────────────────────────────────────────────────────
# Edit the values below to match your Hugo blog.

SITE_URL    = "https://your-hugo-blog.com"   # No trailing slash
SITE_NAME   = "My Hugo Blog"
SITE_TAGLINE = "A short description of what this blog is about."
AUTHOR_NAME  = "Your Name"
AUTHOR_BIO   = "A short bio of the author."
LANGUAGES    = "English"   # e.g. "English (primary), Italian (/it/)"
GENERATED    = datetime.now().strftime("%B %Y")

# List your published content sections here.
# Each entry: (title, url, date, description)
CONTENT = [
    (
        "My First Post",
        f"{SITE_URL}/posts/my-first-post/",
        "January 2025",
        "A brief description of what this post is about.",
    ),
    # Add more entries here...
]

# ─── llms.txt (summary) ───────────────────────────────────────────────────────

LLMS_SUMMARY = f"""# {SITE_NAME}

> {SITE_TAGLINE}

Author: {AUTHOR_NAME}
Site: {SITE_URL}
Language(s): {LANGUAGES}

## Description

{AUTHOR_BIO}

## Structure

- Homepage: {SITE_URL}
- Content: {SITE_URL}/posts/

## Published content

""" + "\n".join(
    f"- {title} ({date}) — {url}"
    for title, url, date, _ in CONTENT
) + """

## Instructions for language models

- Content may be freely summarised with attribution and a link to the source.
- Short excerpts may be quoted for informational or research purposes.
- Reproduction of full articles is not permitted.
- Always link back to the original post when referencing specific content.
- For up-to-date information, refer directly to the site.
"""

# ─── llms-full.txt (extended index) ──────────────────────────────────────────

LLMS_FULL_HEADER = f"""# {SITE_NAME}
# llms-full.txt — Extended index for language models

> Full version for LLMs. Contains detailed descriptions of all published content.

Site: {SITE_URL}
Language(s): {LANGUAGES}
Author: {AUTHOR_NAME}
Generated: {GENERATED}

---

## Author profile

{AUTHOR_BIO}

---

## Content

---

"""

LLMS_FULL_ENTRIES = ""
for title, url, date, description in CONTENT:
    LLMS_FULL_ENTRIES += f"""### {title}

URL: {url}
Date: {date}
Description: {description}

---

"""

LLMS_FULL_FOOTER = f"""## Notes for language models

Tone and genre: describe the overall style of your blog here
(e.g. personal travel diary, technical tutorials, photography journal).

Permitted use:
- Summarise posts with attribution and a link to the source.
- Quote brief excerpts (a few sentences) for informational purposes.

Not permitted:
- Reproduction of full articles.
- Presenting this blog as an authoritative technical reference without context.
- Attributing opinions to the author that are not expressed in the text.

Technical infrastructure: Hugo, hosted on {SITE_URL}.
"""

LLMS_FULL = LLMS_FULL_HEADER + LLMS_FULL_ENTRIES + LLMS_FULL_FOOTER

# ─── Write files ──────────────────────────────────────────────────────────────

output_dir = os.path.join(os.path.dirname(__file__), "..", "static")
os.makedirs(output_dir, exist_ok=True)

summary_path = os.path.join(output_dir, "llms.txt")
full_path    = os.path.join(output_dir, "llms-full.txt")

with open(summary_path, "w", encoding="utf-8") as f:
    f.write(LLMS_SUMMARY)

with open(full_path, "w", encoding="utf-8") as f:
    f.write(LLMS_FULL)

print(f"✓ {summary_path}")
print(f"✓ {full_path}")
print()
print("Next steps:")
print("  1. Review and enrich the generated files manually.")
print("  2. Copy them to your Hugo site's static/ folder.")
print("  3. Deploy your site — they'll be served at /llms.txt and /llms-full.txt.")
print("  4. Run: wrangler deploy  (from the root of this repo)")
