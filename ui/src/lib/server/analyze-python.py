"""Describe crawler source with AST only. Never import or execute project code."""

import ast
import json
import sys


def dotted(node):
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        parent = dotted(node.value)
        return f"{parent}.{node.attr}" if parent else ""
    return ""


def literal(node):
    try:
        return ast.literal_eval(node)
    except (ValueError, TypeError, SyntaxError):
        return None


def class_members(cls):
    """Include non-method assignments so they correctly mask inherited methods."""
    result = {}
    for statement in cls.body:
        if isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef)):
            result[statement.name] = statement
        elif isinstance(statement, ast.Assign):
            for target in statement.targets:
                if isinstance(target, ast.Name):
                    result[target.id] = statement.value
        elif (
            isinstance(statement, ast.AnnAssign)
            and isinstance(statement.target, ast.Name)
            and statement.value is not None
        ):
            result[statement.target.id] = statement.value
    return result


class LocalClasses:
    """C3 method resolution over source classes; external bases stay opaque."""

    def __init__(self, modules):
        self.classes = {
            f"{module}.{name}": (cls, resolve, path)
            for path, (classes, resolve, module) in modules.items()
            for name, cls in classes.items()
        }
        self.orders = {}

    def order(self, name, visiting=()):
        if name in self.orders:
            return self.orders[name]
        if name in visiting:
            raise ValueError(f"Cyclic inheritance: {name}")
        if name not in self.classes:
            return [name] if name == "object" else [name, "object"]
        cls, resolve, _ = self.classes[name]
        if any(not dotted(base) for base in cls.bases):
            raise ValueError(f"Dynamic base class cannot be resolved: {name}")
        bases = [resolve(dotted(base)) for base in cls.bases] or ["object"]
        if len(set(bases)) != len(bases):
            raise ValueError(f"Duplicate base class: {name}")
        sequences = [self.order(base, (*visiting, name))[:] for base in bases]
        sequences.append(bases[:])
        order = [name]
        while any(sequences):
            sequences = [seq for seq in sequences if seq]
            candidate = next(
                (
                    seq[0]
                    for seq in sequences
                    if not any(seq[0] in other[1:] for other in sequences)
                ),
                None,
            )
            if candidate is None:
                raise ValueError(f"Inconsistent method resolution order: {name}")
            order.append(candidate)
            for seq in sequences:
                if seq[0] == candidate:
                    seq.pop(0)
        self.orders[name] = order
        return order

    def members(self, name):
        members = {}
        for owner in self.order(name):
            if owner not in self.classes:
                continue
            cls, resolve, path = self.classes[owner]
            for key, node in class_members(cls).items():
                members.setdefault(key, (node, resolve, path))
        return members


class Handler(ast.NodeVisitor):
    """Conservative value flow through local assignments, lists and returned values."""

    def __init__(self, resolve, models, response):
        self.resolve = resolve
        self.models = models
        self.response = response
        self.values = {}
        self.outputs = set()
        self.item_types = {}

    def value(self, node):
        if isinstance(node, ast.Name):
            return self.values.get(node.id, set())
        if isinstance(node, (ast.List, ast.Tuple, ast.Set)):
            return set().union(*(self.value(value) for value in node.elts))
        if isinstance(node, (ast.ListComp, ast.SetComp, ast.GeneratorExp)):
            return self.value(node.elt)
        if isinstance(node, ast.IfExp):
            return self.value(node.body) | self.value(node.orelse)
        if isinstance(node, ast.Await):
            return self.value(node.value)
        if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
            return self.value(node.left) | self.value(node.right)
        if isinstance(node, ast.Dict):
            return {"item:dict"}
        if not isinstance(node, ast.Call):
            return set()
        if isinstance(node.func, ast.Call) and dotted(node.func.func) == "getattr":
            args = node.func.args
            if len(args) >= 2 and dotted(args[0]) == "self":
                name = literal(args[1])
                return (
                    {f"call:{name}"}
                    if isinstance(name, str)
                    else {"unresolved:Dynamic handler dispatch"}
                )
        if (
            isinstance(node.func, ast.Attribute)
            and isinstance(node.func.value, ast.Call)
            and dotted(node.func.value.func) == "super"
        ):
            return {f"unresolved:super().{node.func.attr}"}
        name = dotted(node.func)
        resolved = self.resolve(name)
        if resolved in self.models:
            self.item_types[name] = resolved
            return {f"item:{name}"}
        if name.startswith("self."):
            return {f"call:{name[5:]}"}
        if name in (
            f"{self.response}.follow",
            f"{self.response}.request",
        ) or resolved in {
            "webuse.CrawlRequest",
            "webuse.RequestOptions",
            "webuse.models.CrawlRequest",
            "webuse.models.RequestOptions",
        }:
            keywords = {keyword.arg: keyword.value for keyword in node.keywords}
            callback = dotted(keywords.get("callback"))
            if callback.startswith("self."):
                return {f"call:{callback[5:]}"}
            page_node = keywords.get("page_type")
            page = literal(page_node)
            if None in keywords or "callback" in keywords:
                return set()  # Dynamic request options/callbacks cannot be resolved.
            if page_node is not None and not isinstance(page, str):
                if not (
                    isinstance(page_node, ast.Constant) and page_node.value is None
                ):
                    return set()
            return {f"request:{page if isinstance(page, str) else 'default'}"}
        return set()

    def visit_Assign(self, node):
        for target in node.targets:
            if isinstance(target, ast.Name):
                self.values[target.id] = self.values.get(target.id, set()) | self.value(
                    node.value
                )
        self.generic_visit(node.value)

    def visit_AnnAssign(self, node):
        if isinstance(node.target, ast.Name):
            self.values[node.target.id] = self.values.get(
                node.target.id, set()
            ) | self.value(node.value)

    def visit_Call(self, node):
        name = dotted(node.func)
        if name.startswith("self.parse"):
            self.outputs.add(f"call:{name[5:]}")
        if isinstance(node.func, ast.Attribute) and isinstance(
            node.func.value, ast.Name
        ):
            if node.func.attr in {"append", "extend"} and node.args:
                name = node.func.value.id
                self.values[name] = self.values.get(name, set()) | self.value(
                    node.args[0]
                )
        self.generic_visit(node)

    def visit_Return(self, node):
        self.outputs |= self.value(node.value)

    def visit_Yield(self, node):
        self.outputs |= self.value(node.value)

    visit_YieldFrom = visit_Yield

    # Nested scopes and strings are not crawler operations.
    def visit_FunctionDef(self, node):
        pass

    visit_AsyncFunctionDef = visit_FunctionDef
    visit_ClassDef = visit_FunctionDef
    visit_Lambda = visit_FunctionDef


def analyze(files):
    modules = {}
    aliases_by_module = {}
    result = {}
    for file in files:
        path = file["path"]
        if not path.endswith(".py"):
            continue
        try:
            tree = ast.parse(file["content"], filename=path)
        except (SyntaxError, ValueError, RecursionError) as error:
            result[path] = {"classes": [], "error": str(error)}
            continue
        module = path.removesuffix(".py").replace("/", ".").removesuffix(".__init__")
        aliases = {}
        for statement in tree.body:
            if isinstance(statement, ast.Import):
                for alias in statement.names:
                    aliases[alias.asname or alias.name.split(".")[0]] = (
                        alias.name if alias.asname else alias.name.split(".")[0]
                    )
            elif isinstance(statement, ast.ImportFrom):
                prefix = statement.module or ""
                if statement.level:
                    package = (
                        module.split(".")
                        if path.endswith("/__init__.py")
                        else module.split(".")[:-1]
                    )
                    prefix = ".".join(
                        package[: len(package) - statement.level + 1]
                        + ([prefix] if prefix else [])
                    )
                for alias in statement.names:
                    aliases[alias.asname or alias.name] = f"{prefix}.{alias.name}"
        classes = {
            node.name: node for node in tree.body if isinstance(node, ast.ClassDef)
        }

        def resolve(name, aliases=aliases, classes=classes, module=module):
            root, dot, tail = name.partition(".")
            return canonical(
                aliases.get(root, f"{module}.{root}" if root in classes else root)
                + (dot + tail if dot else "")
            )

        aliases_by_module[module] = aliases
        modules[path] = (classes, resolve, module)
        result[path] = {"classes": []}

    def canonical(name):
        # Follow explicit local re-exports, without executing package __init__ files.
        seen = set()
        while name not in seen:
            seen.add(name)
            module, _, symbol = name.rpartition(".")
            target = aliases_by_module.get(module, {}).get(symbol)
            if not target:
                break
            name = target
        return name

    local = LocalClasses(modules)
    models = {"pydantic.BaseModel"}
    spiders = {
        "webuse.Spider",
        "webuse.AsyncSpider",
        "webuse.AgenticSpider",
        "Spider",
        "AsyncSpider",
    }
    # Resolve local inheritance without importing any module.
    for _ in range(sum(len(entry[0]) for entry in modules.values()) + 1):
        before = len(models) + len(spiders)
        for classes, resolve, module in modules.values():
            for name, cls in classes.items():
                bases = {resolve(dotted(base)) for base in cls.bases}
                if bases & models:
                    models.add(f"{module}.{name}")
                if bases & spiders:
                    spiders.add(f"{module}.{name}")
        if before == len(models) + len(spiders):
            break
    for path, (classes, resolve, module) in modules.items():
        for name, cls in classes.items():
            try:
                members = local.members(f"{module}.{name}")
            except (ValueError, RecursionError) as error:
                result[path]["error"] = str(error) or f"Inheritance is too deep: {name}"
                members = {
                    key: (value, resolve, path)
                    for key, value in class_members(cls).items()
                }
            attrs = {key: entry[0] for key, entry in members.items()}
            if f"{module}.{name}" not in spiders and "spider_config_path" not in attrs:
                continue
            routes = {}
            route_node = attrs.get("routes")
            if isinstance(route_node, ast.Dict):
                for key, value in zip(route_node.keys, route_node.values):
                    page = literal(key)
                    handler = literal(value) or dotted(value).removeprefix("self.")
                    if isinstance(page, str) and isinstance(handler, str):
                        routes[page] = handler
            handlers = []
            for method, method_resolve, source_path in members.values():
                if not isinstance(method, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    continue
                if (
                    not method.name.startswith("parse")
                    and method.name not in routes.values()
                ):
                    continue
                args = method.args.posonlyargs + method.args.args
                visitor = Handler(
                    method_resolve, models, args[1].arg if len(args) > 1 else "response"
                )
                for statement in method.body:
                    visitor.visit(statement)
                handlers.append(
                    {
                        "name": method.name,
                        "line": method.lineno,
                        "sourcePath": source_path,
                        "docstring": ast.get_docstring(method),
                        "itemTypes": {
                            name: model
                            for name, model in sorted(visitor.item_types.items())
                            if f"item:{name}" in visitor.outputs
                        },
                        **{
                            key: sorted(
                                value.split(":", 1)[1]
                                for value in visitor.outputs
                                if value.startswith(prefix + ":")
                            )
                            for key, prefix in (
                                ("calls", "call"),
                                ("requests", "request"),
                                ("items", "item"),
                                ("unresolved", "unresolved"),
                            )
                        },
                    }
                )
            starts = literal(attrs.get("start_urls"))
            config = literal(attrs.get("spider_config_path"))
            result[path]["classes"].append(
                {
                    "name": name,
                    "configPath": config if isinstance(config, str) else None,
                    "startUrls": [starts]
                    if isinstance(starts, str)
                    else [url for url in starts if isinstance(url, str)]
                    if isinstance(starts, (list, tuple))
                    else [],
                    "routes": routes,
                    "handlers": handlers,
                }
            )
    return result


if __name__ == "__main__":
    print(json.dumps(analyze(json.load(sys.stdin))))
