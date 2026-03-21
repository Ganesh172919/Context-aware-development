from pathlib import Path

from playwright.sync_api import sync_playwright


def main() -> None:
    research_dir = Path(__file__).resolve().parent
    html_path = research_dir / "contextos_cli_first_case_study.html"
    pdf_path = research_dir / "contextos_cli_first_case_study.pdf"

    if not html_path.exists():
        raise SystemExit(f"Missing HTML source: {html_path}")

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page(viewport={"width": 1440, "height": 1920})
        page.goto(html_path.as_uri(), wait_until="networkidle")
        page.emulate_media(media="print")
        page.pdf(
            path=str(pdf_path),
            format="A4",
            print_background=True,
            margin={
                "top": "14mm",
                "right": "12mm",
                "bottom": "16mm",
                "left": "12mm",
            },
        )
        browser.close()

    print(f"Wrote {pdf_path}")


if __name__ == "__main__":
    main()
