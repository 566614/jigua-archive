from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
ARCHIVE = ROOT / "dist" / "jigua-archive-aiui.zip"


def main() -> None:
    ARCHIVE.parent.mkdir(exist_ok=True)
    with ZipFile(ARCHIVE, "w", ZIP_DEFLATED) as archive:
        for source in sorted((ROOT / "aiui").rglob("*")):
            if source.is_file() and source.relative_to(ROOT).as_posix() != "aiui/pages/index/_sim.mjs":
                archive.write(source, source.relative_to(ROOT).as_posix())
    print(ARCHIVE)


if __name__ == "__main__":
    main()
