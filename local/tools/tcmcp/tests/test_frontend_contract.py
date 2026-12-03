from pathlib import Path

WEB = Path(__file__).resolve().parents[1] / "web" / "src"


def test_wizard_and_schema_inspector_exist():
    app = (WEB / "App.tsx").read_text()
    inspector = (WEB / "components" / "SchemaInspector.tsx").read_text()
    assert "Select products" in app
    assert "Bind cloud resources" in app
    assert "Bind Redis" in app
    assert "MCP Schema" in app
    assert "previewSchema" in app
    assert "disabled_tools" in app
    assert 'label="Transport"' not in app
    assert "setTransport" not in app
    assert "Install and deploy" in app
    assert "Docker Server" in app
    assert "TCMCP_AUTH_TOKEN" in app
    assert "Copy start command" in app
    assert "Copy HTTP config" in app
    assert "Copy config" in app
    assert "mcpConfigCopy" in app
    assert "Copying includes the keys you just entered" in app
    assert "By product" in inspector
    assert "Flat list" in inspector
    assert "View raw JSON" in inspector
    assert "enum" in inspector
