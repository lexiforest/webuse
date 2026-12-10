import scrapy


class CatalogSpider(scrapy.Spider):
    name = "catalog"
    start_urls = ["http://127.0.0.1:8765/catalog/"]

    def parse(self, response):
        for product in response.css("article.product"):
            yield {
                "id": product.attrib["data-id"],
                "title": product.css("h2::text").get(),
                "price": product.css(".price::text").get(),
            }
        for link in response.css("a.next::attr(href)").getall():
            yield response.follow(link, callback=self.parse)
