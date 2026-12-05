from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
ARCHIVE = ROOT / "dist" / "jigua-archive-aiui.zip"


def main() -> None:
    ARCHIVE.parent.mkdir(exist_ok=True)
    with ZipFile(ARCHIVE, "w", ZIP_DEFLATED) as archive:
        project = ROOT / "aiui"
        for source in sorted(project.rglob("*")):
            relative = source.relative_to(project)
            if source.is_file() and ".aix" not in relative.parts and relative.as_posix() != "pages/index/_sim.mjs":
                archive.write(source, relative.as_posix())
    print(ARCHIVE)


if __name__ == "__main__":
    main()
