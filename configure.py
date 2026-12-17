"""
configure.py: connect the site to your Supabase project (Python 3, no extra packages).

    py -3 configure.py https://abcdefgh.supabase.co sb_publishable_xxxxx

It writes the two values in js/supabase-config.js and puts the same address in the
Content-Security-Policy of the three HTML pages, so browsers allow that one server and no other.
It refuses secret keys: those would give every visitor full access to the database.
"""

import base64
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PAGES = ("index.html", "book.html", "owner.html")


def legacy_role(key):
    """Role inside an old-style key (a JWT), e.g. 'anon' or 'service_role'."""
    try:
        payload = key.split(".")[1]
        return json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4))).get("role")
    except (IndexError, ValueError, AttributeError):
        return None


def replace_once(path, pattern, new):
    text = path.read_bytes().decode("utf-8")  # bytes, so line endings stay as they are
    text, count = re.subn(pattern, lambda _: new, text)
    if count != 1:
        sys.exit(f"{path.name}: expected one match, found {count}. Nothing was changed in it.")
    path.write_bytes(text.encode("utf-8"))


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    url, key = sys.argv[1].strip().rstrip("/"), sys.argv[2].strip()

    if not re.fullmatch(r"https://[a-z0-9-]+\.supabase\.co", url):
        sys.exit("The URL must look like https://abcdefgh.supabase.co")
    if key.startswith("sb_secret_") or legacy_role(key) == "service_role":
        sys.exit("STOP: that is a SECRET key. Use the publishable key (sb_publishable_...).")
    if not re.fullmatch(r"sb_publishable_[A-Za-z0-9_-]+", key) and legacy_role(key) != "anon":
        sys.exit("The key must be the publishable key (sb_publishable_...).")

    config = ROOT / "js" / "supabase-config.js"
    replace_once(config, r"SUPABASE_URL = '[^']*'", f"SUPABASE_URL = '{url}'")
    replace_once(config, r"SUPABASE_KEY = '[^']*'", f"SUPABASE_KEY = '{key}'")
    for page in PAGES:
        replace_once(ROOT / page, r"connect-src [^;\"]*", f"connect-src {url}")
    print("Done. Both values are public, so it is safe to commit them.")


if __name__ == "__main__":
    main()
