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
                raise RuntimeError(
                    f"Browser navigation returned HTTP {page.status_code}"
                )
            page.wait_for_selector(".quote .author", state="attached", timeout=5)
            document = Document(page.html(), url=page.current_url())

        for quote in document.find_all(css=".quote"):
            yield Quote(
                text=quote.find(css=".text").text(),
                author=quote.find(css=".author").text(),
            )
        next_page = document.find(css="li.next a")
        if next_page is not None:
            yield response.follow(next_page.attr("href"))
