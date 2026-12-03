"""AST inspection must never import crawler code or mistake text for operations."""

import importlib.util
from pathlib import Path

SCRIPT = Path(__file__).parents[1] / "ui/src/lib/server/analyze-python.py"
spec = importlib.util.spec_from_file_location("visual_analysis", SCRIPT)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def analyze(source, extras=()):
    return module.analyze([{"path": "spiders/demo.py", "content": source}, *extras])


def test_literal_metadata_aliases_and_output_flow(tmp_path):
    marker = tmp_path / "must-not-exist"
    result = analyze(
        f'''from webuse import Spider as Crawler, CrawlRequest as Request
from models import Product as Record
raise RuntimeError("never executed")
open({str(marker)!r}, "w").write("bad")
class Shop(Crawler):
    """spider_config_path = 'fake.yaml'
    def parse_fake(self, response): return FakeItem()
    """
    spider_config_path: str = (
        "spiders/" "shop.yaml"
    )
    start_urls = ["https://example.com"]
    routes = {{"detail": "parse_detail"}}
    async def parse(self, response):
        """Discover product pages.

        Keep <markup> & Unicode 中文 as plain text.
        """
        # return response.follow("fake", page_type="fake")
        unused = Record(name="unused")
        def nested():
            return response.follow("nested", page_type="nested")
        return [Request("detail", page_type="detail")]
    def parse_detail(self, response):
        items: list = [Record(name="first")]
        items.append(Record(name="second"))
        return items, [response.follow("next", page_type="detail")]
''',
        [
            {
                "path": "models.py",
                "content": "from pydantic import BaseModel as Model\nclass Product(Model):\n    name: str",
            }
        ],
    )
    cls = result["spiders/demo.py"]["classes"][0]
    assert cls["configPath"] == "spiders/shop.yaml"
    assert cls["startUrls"] == ["https://example.com"]
    assert cls["routes"] == {"detail": "parse_detail"}
    assert [handler["name"] for handler in cls["handlers"]] == ["parse", "parse_detail"]
    assert cls["handlers"][0]["docstring"] == (
        "Discover product pages.\n\nKeep <markup> & Unicode 中文 as plain text."
    )
    assert cls["handlers"][1]["docstring"] is None
    assert cls["handlers"][0]["items"] == []
    assert cls["handlers"][0]["requests"] == ["detail"]
    assert cls["handlers"][1]["items"] == ["Record"]
    assert cls["handlers"][1]["itemTypes"] == {"Record": "models.Product"}
    assert cls["handlers"][1]["requests"] == ["detail"]
    assert not marker.exists()


def test_class_isolation_yields_callbacks_and_dynamic_config():
    result = analyze("""from webuse import AsyncSpider
class One(AsyncSpider):
    spider_config_path = make_path()
    def parse(self, response):
        return self.parse_list(response)
    def parse_list(self, response):
        yield response.follow("x", callback=self.parse_detail)
    def parse_detail(self, response):
        yield {"title": "test"}
class Two(AsyncSpider):
    spider_config_path = "two.yaml"
    def parse(self, response):
        return []
""")["spiders/demo.py"]["classes"]
    assert len(result) == 2
    assert result[0]["configPath"] is None
    assert result[0]["handlers"][0]["calls"] == ["parse_list"]
    assert result[0]["handlers"][1]["calls"] == ["parse_detail"]
    assert result[0]["handlers"][2]["items"] == ["dict"]
    assert result[1]["configPath"] == "two.yaml"
    assert result[1]["handlers"][0]["items"] == []


def test_broken_file_does_not_hide_other_spiders():
    result = analyze(
        "class Broken(:",
        [
            {
                "path": "spiders/valid.py",
                "content": "from webuse import Spider\nclass Valid(Spider):\n    pass",
            }
        ],
    )
    assert result["spiders/demo.py"]["error"]
    assert result["spiders/valid.py"]["classes"][0]["name"] == "Valid"


def test_dynamic_request_destinations_are_not_guessed():
    result = analyze("""from webuse import Spider
class Dynamic(Spider):
    def parse(self, response):
        yield response.follow("x", page_type=choose_page())
        yield response.follow("x", **options)
        yield response.follow("x", callback=choose_callback())
""")
    handler = result["spiders/demo.py"]["classes"][0]["handlers"][0]
    assert handler["requests"] == []
    assert handler["calls"] == []


def test_local_mixins_reexports_and_inherited_metadata():
    result = analyze(
        """from webuse import Spider
from support import Pages as PagesAlias
class Demo(PagesAlias, Spider):
    def parse(self, response):
        return self.parse_openapi(response)
    def parse_detail(self, response):
        return {"override": True}
    parse_disabled = None
""",
        [
            {"path": "support/__init__.py", "content": "from .pages import Pages"},
            {
                "path": "support/pages.py",
                "content": '''from .models import Record as Output
raise RuntimeError("must not execute")
class Pages:
    spider_config_path = "spiders/demo.yaml"
    start_urls = ["https://example.com/api"]
    routes = {"detail": "parse_detail", "custom": "handle_custom"}
    def parse_openapi(self, response):
        """Parse the inherited API endpoint."""
        return [Output(), response.follow("next", page_type="detail")]
    def parse_detail(self, response):
        return Output()
    def handle_custom(self, response):
        return self.parse_detail(response)
    def parse_disabled(self, response):
        return Output()
''',
            },
            {
                "path": "support/models.py",
                "content": "from pydantic import BaseModel\nclass Record(BaseModel): pass",
            },
        ],
    )
    cls = result["spiders/demo.py"]["classes"][0]
    assert cls["configPath"] == "spiders/demo.yaml"
    assert cls["startUrls"] == ["https://example.com/api"]
    assert cls["routes"]["custom"] == "handle_custom"
    handlers = {handler["name"]: handler for handler in cls["handlers"]}
    assert handlers["parse"]["calls"] == ["parse_openapi"]
    assert handlers["parse_openapi"]["sourcePath"] == "support/pages.py"
    assert handlers["parse_openapi"]["docstring"] == "Parse the inherited API endpoint."
    assert handlers["parse_openapi"]["items"] == ["Output"]
    assert handlers["parse_openapi"]["requests"] == ["detail"]
    assert handlers["parse_detail"]["items"] == ["dict"]
    assert handlers["handle_custom"]["calls"] == ["parse_detail"]
    assert "parse_disabled" not in handlers


def test_diamond_uses_c3_not_depth_first_and_preserves_annotation_only_members():
    cls = analyze('''from webuse import Spider
class Root:
    start_urls = ["https://root.example"]
    def parse(self, response):
        """Root handler."""
        return []
class Left(Root):
    pass
class Right(Root):
    start_urls = ["https://right.example"]
    def parse(self, response):
        """Right handler wins over Root."""
        return {"right": True}
class Demo(Left, Right, Spider):
    start_urls: list[str]
''')["spiders/demo.py"]["classes"][0]
    assert cls["startUrls"] == ["https://right.example"]
    assert cls["handlers"][0]["docstring"] == "Right handler wins over Root."
    assert cls["handlers"][0]["items"] == ["dict"]


def test_bad_inheritance_is_reported_without_hiding_valid_classes():
    result = analyze("""from webuse import Spider
class A(B): pass
class B(A, Spider): pass
class Good(Spider):
    def parse(self, response): return {"ok": True}
""")["spiders/demo.py"]
    assert "Cyclic inheritance" in result["error"]
    good = next(cls for cls in result["classes"] if cls["name"] == "Good")
    assert good["handlers"][0]["items"] == ["dict"]
    invalid = analyze("""from webuse import Spider
class A: pass
class B: pass
class X(A, B): pass
class Y(B, A): pass
class Demo(X, Y, Spider): pass
""")["spiders/demo.py"]
    assert "Inconsistent method resolution order" in invalid["error"]


def test_dynamic_dispatch_is_explicit_and_literal_getattr_is_resolved():
    cls = analyze("""from webuse import Spider
class Demo(Spider):
    def parse(self, response):
        return getattr(self, choose_handler())(response)
    def parse_literal(self, response):
        return getattr(self, "parse_detail")(response)
    def parse_detail(self, response):
        return super().parse(response)
""")["spiders/demo.py"]["classes"][0]
    handlers = {handler["name"]: handler for handler in cls["handlers"]}
    assert handlers["parse"]["unresolved"] == ["Dynamic handler dispatch"]
    assert handlers["parse"]["calls"] == []
    assert handlers["parse_literal"]["calls"] == ["parse_detail"]
    assert handlers["parse_detail"]["unresolved"] == ["super().parse"]


def test_direct_calls_and_dynamic_bases_are_not_silently_dropped():
    result = analyze("""from webuse import Spider
class Demo(make_base().Mixin, Spider):
    def parse(self, response):
        self.parse_detail(response)
    def parse_detail(self, response):
        return {"ok": True}
""")["spiders/demo.py"]
    assert "Dynamic base class" in result["error"]
    assert result["classes"][0]["handlers"][0]["calls"] == ["parse_detail"]
