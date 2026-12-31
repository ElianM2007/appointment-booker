"""
build_demo.py: build the no-backend demo of the site (Python 3, no extra packages).

    py -3 build_demo.py

Writes dist/demo/ (the site, with js/api.js swapped for demo/api.js, which answers like the
database but keeps sample data in the browser) and dist/appointment-booker-demo.zip.
Run the demo with  py -3 dist/demo/server.py  or double-click dist/demo/start.cmd.
"""

import shutil
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DIST = ROOT / "dist"
OUT = DIST / "demo"
SITE = ["index.html", "book.html", "owner.html", "css", "js", "img", "server.py", "start.cmd"]


def main():
    shutil.rmtree(OUT, ignore_errors=True)
    OUT.mkdir(parents=True)
    for name in SITE:
        source = ROOT / name
        if source.is_dir():
            shutil.copytree(source, OUT / name)
        else:
            shutil.copy2(source, OUT / name)

    # The only two differences from the real site: a fake api.js and the banner's styles.
    shutil.copy2(ROOT / "demo" / "api.js", OUT / "js" / "api.js")
    with open(OUT / "css" / "components.css", "a", encoding="utf-8") as css:
        css.write("\n" + (ROOT / "demo" / "demo.css").read_text(encoding="utf-8"))

    archive = DIST / "appointment-booker-demo.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as zip_file:
        for file in sorted(OUT.rglob("*")):
            if file.is_file():
                zip_file.write(file, Path("appointment-booker-demo") / file.relative_to(OUT))
    print(f"Built {OUT} and {archive}")


if __name__ == "__main__":
    main()
