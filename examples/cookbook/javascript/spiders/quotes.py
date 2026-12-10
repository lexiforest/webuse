import brimp
import webuse
from pydantic import BaseModel
from webuse.extract import Document


class Quote(BaseModel):
    text: str
    author: str


class QuotesSpider(webuse.Spider):
    spider_config_path = "spiders/quotes.yaml"
    item_model = Quote

    def parse(self, response):
        response.raise_for_status()
        with brimp.Session(engine="webkit", timeout=20) as browser:
            page = browser.get(response.url)
            if page.status_code >= 400:
                raise RuntimeError(f"Browser returned HTTP {page.status_code}")
            page.wait_for_selector(
                ".quote:first-child .author", state="attached", timeout=5
            )
            document = Document(page.html(), url=page.current_url())
        for quote in document.find_all(css=".quote"):
            text = quote.find(css=".text")
            author = quote.find(css=".author")
            if text is None or author is None:
                raise ValueError("Quote is missing text or author")
            yield Quote(text=text.text(), author=author.text())
