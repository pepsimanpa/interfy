"""Regression tests for the consolidated export screen's backend operations."""
import asyncio
import io
import json
import unittest

from fastapi import HTTPException, UploadFile
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.database import Base
from app.models import (
    User, Project, IntegrationTarget, Message, MessageField, MessageEnumValue,
    MessageTxTargetItem, MessageRxTargetItem,
    SystemNodeProfile, SystemIpAssignment, SystemPortBinding, SystemTransportConnection,
)
from app.routers.export import (
    SelectedNodeExportRequest, selected_node_messages, export_selected_nodes,
)
from app.routers.collaboration import build_partner_package, PartnerExportRequest, export_partner_package, _selected_system_configuration
from app.routers.partial_update import _partner_relation_baseline, _prepare_partial_messages, _load_existing_messages, apply_partial_update
from app.routers.project_json import export_project_json
from app.services.exporters import render_header, _header_decimal_literal


class UnifiedExportTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://", connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )

        @event.listens_for(self.engine, "connect")
        def enable_fk(connection, _):
            cursor = connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

        Base.metadata.create_all(self.engine)
        self.db = Session(self.engine)
        self.user = User(email="exporter", password_hash="pass")
        self.db.add(self.user)
        self.db.flush()
        self.project = Project(name="Scope Test", acronym="SCOPE", owner_id=self.user.id)
        self.other = Project(name="Foreign", acronym="FOREIGN", owner_id=self.user.id)
        self.db.add_all([self.project, self.other])
        self.db.flush()
        self.a = IntegrationTarget(project_id=self.project.id, name="Node_A")
        self.b = IntegrationTarget(project_id=self.project.id, name="Node_B")
        self.foreign = IntegrationTarget(project_id=self.other.id, name="Foreign_Node")
        self.db.add_all([self.a, self.b, self.foreign])
        self.db.flush()

        self.sent = Message(project_id=self.project.id, name="Sent", struct_name="T_SENT", period="비주기", definition_type="STRUCT")
        self.received = Message(project_id=self.project.id, name="Received", struct_name="T_RECEIVED", period="비주기", definition_type="STRUCT")
        self.ref = Message(project_id=self.project.id, name="Shared type", struct_name="T_SHARED", period="비주기", definition_type="ENUM")
        self.unrelated = Message(project_id=self.project.id, name="Other", struct_name="T_OTHER", period="비주기", definition_type="STRUCT")
        self.db.add_all([self.sent, self.received, self.ref, self.unrelated])
        self.db.flush()
        self.db.add_all([
            MessageField(message_id=self.sent.id, name="status", variable_name="status", type="T_SHARED",
                         type_kind="ENUM", ref_message_id=self.ref.id, order_index=1),
            MessageEnumValue(message_id=self.ref.id, name="READY", value=1, order_index=1),
            MessageTxTargetItem(message_id=self.sent.id, target_id=self.a.id),
            MessageRxTargetItem(message_id=self.received.id, target_id=self.a.id),
            MessageTxTargetItem(message_id=self.received.id, target_id=self.b.id),
        ])
        self.db.commit()

    def tearDown(self):
        self.db.rollback()
        self.db.close()
        Base.metadata.drop_all(self.engine)
        self.engine.dispose()

    def names_for(self, ids, direction):
        return {
            item.struct_name for item in selected_node_messages(self.db, self.project.id, ids, direction)[1]
        }

    def test_tx_rx_all_for_one_node(self):
        self.assertEqual(self.names_for([self.a.id], "tx"), {"T_SENT", "T_SHARED"})
        self.assertEqual(self.names_for([self.a.id], "rx"), {"T_RECEIVED"})
        self.assertEqual(self.names_for([self.a.id], "all"), {"T_SENT", "T_SHARED", "T_RECEIVED"})

    def test_multi_node_union_is_deduplicated_and_preserves_referenced_types(self):
        ids = [self.a.id, self.b.id, self.a.id]
        result = selected_node_messages(self.db, self.project.id, ids, "tx")[1]
        self.assertEqual({item.struct_name for item in result}, {"T_SENT", "T_RECEIVED", "T_SHARED"})
        self.assertEqual(len(result), 3)

    def test_invalid_targets_and_direction_are_rejected(self):
        for ids, direction in [
            ([], "all"),
            ([self.foreign.id], "all"),
            ([self.a.id, self.foreign.id], "tx"),
            ([self.a.id], "other"),
        ]:
            with self.subTest(ids=ids, direction=direction):
                with self.assertRaises(HTTPException) as exc:
                    selected_node_messages(self.db, self.project.id, ids, direction)
                self.assertEqual(exc.exception.status_code, 422)

    def test_code_output_for_selected_nodes(self):
        payload = SelectedNodeExportRequest(target_ids=[self.a.id], direction="tx")
        for output_format, extension in [("header", ".h"), ("idl", ".idl"), ("csharp", ".cs")]:
            with self.subTest(output_format=output_format):
                response = export_selected_nodes(
                    self.project.id, output_format, payload, timezone="Asia/Seoul",
                    db=self.db, current_user=self.user,
                )
                self.assertIn(extension, response.headers["content-disposition"])
                self.assertTrue(response.body)
        with self.assertRaises(HTTPException) as exc:
            export_selected_nodes(
                self.project.id, "invalid", payload, db=self.db, current_user=self.user,
            )
        self.assertEqual(exc.exception.status_code, 422)

    def test_header_macros_are_decimal_literals_and_nonperiodic_is_zero(self):
        self.sent.infocode = "0008"
        self.sent.period = "0050"
        self.received.infocode = "123"
        self.received.period = "비주기"
        self.db.flush()

        content = render_header("Scope Test", [self.sent, self.received], "SCOPE")
        self.assertIn("#define T_SENT_INFOCODE 8\n", content)
        self.assertIn("#define T_SENT_PERIOD 50\n", content)
        self.assertIn("#define T_RECEIVED_INFOCODE 123\n", content)
        self.assertIn("#define T_RECEIVED_PERIOD 0\n", content)
        self.assertNotIn('#define T_SENT_INFOCODE "', content)
        self.assertNotIn('#define T_SENT_PERIOD "', content)
        self.assertEqual(_header_decimal_literal(None, period=True), "0")
        self.assertEqual(_header_decimal_literal("000", period=True), "0")
        with self.assertRaises(ValueError):
            _header_decimal_literal("not-a-number")

    def test_header_comments_flatten_newlines_without_affecting_field_metadata(self):
        self.sent.name = "상태\n정보"
        self.sent.period = "비주기"
        field = next(field for field in self.sent.fields if field.name == "status")
        field.purpose = "첫째 줄\n둘째 줄"
        field.value_range = "0~10\r\n11~20"
        field.note = "검토\t대상"
        field.description = "상세\n설명"
        self.ref.enum_values[0].description = "정상\n동작"
        self.db.flush()

        content = render_header("Scope Test", [self.sent, self.ref], "SCOPE")
        self.assertIn("// 상태 정보\n", content)
        self.assertIn("// 정상 동작\n", content)
        line = next(line for line in content.splitlines() if " status;" in line)
        self.assertIn("용도: 첫째 줄 둘째 줄", line)
        self.assertIn("허용값: 0~10 11~20", line)
        self.assertIn("비고: 검토 대상", line)
        self.assertIn("상세 설명", line)
        self.assertNotIn("\\n", line)
        self.assertEqual(field.purpose, "첫째 줄\n둘째 줄")
        self.assertEqual(field.value_range, "0~10\r\n11~20")

    def test_partner_json_direction_respects_selected_node_roles(self):
        sample = {
            "format": "interfy-project", "version": 1,
            "project": {"name": "Scope Test"},
            "messages": [
                {"name": "TX", "struct_name": "T_TX", "tx_targets": ["Node_A"], "rx_targets": ["Node_B"], "fields": []},
                {"name": "RX", "struct_name": "T_RX", "tx_targets": ["Node_B"], "rx_targets": ["Node_A"], "fields": []},
            ],
            "groups": [], "labels": [],
            "integration_targets": [{"name": "Node_A"}, {"name": "Node_B"}],
        }
        self.assertEqual(PartnerExportRequest(target_ids=[1]).direction, "all")
        tx = build_partner_package(sample, ["Node_A"], direction="tx")
        rx = build_partner_package(sample, ["Node_A"], direction="rx")
        both = build_partner_package(sample, ["Node_A"], direction="all")
        self.assertEqual([item["struct_name"] for item in tx["messages"]], ["T_TX"])
        self.assertEqual([item["struct_name"] for item in rx["messages"]], ["T_RX"])
        self.assertEqual(len(both["messages"]), 2)
        self.assertEqual(tx["collaboration"]["selected_targets"], ["Node_A"])
        self.assertEqual(tx["collaboration"]["base_messages"], tx["messages"])


    def test_scoped_partner_json_hides_other_nodes_even_in_comparison_snapshot(self):
        example = {
            "format": "interfy-project", "version": 1,
            "project": {"name": "Scope Test"},
            "messages": [
                {"name": "Test", "struct_name": "T_TEST",
                 "tx_targets": ["Node_A", "Node_C"],
                 "rx_targets": ["Node_B", "Node_D", "Node_E"], "fields": []},
            ],
            "groups": [], "labels": [],
            "integration_targets": [
                {"name": name} for name in ["Node_A", "Node_B", "Node_C", "Node_D", "Node_E"]
            ],
        }
        self.assertFalse(PartnerExportRequest(target_ids=[1]).restrict_relations)
        normal = build_partner_package(example, ["Node_A", "Node_B"])
        self.assertEqual(normal["messages"][0]["rx_targets"], ["Node_B", "Node_D", "Node_E"])
        scoped = build_partner_package(
            example, ["Node_A", "Node_B"], restrict_relations=True,
        )
        self.assertEqual(scoped["messages"][0]["tx_targets"], ["Node_A"])
        self.assertEqual(scoped["messages"][0]["rx_targets"], ["Node_B"])
        self.assertEqual(
            {n["name"] for n in scoped["integration_targets"]}, {"Node_A", "Node_B"},
        )
        self.assertTrue(scoped["collaboration"]["restrict_relations"])
        self.assertEqual(scoped["collaboration"]["base_messages"], scoped["messages"])
        self.assertEqual(scoped["collaboration"]["base_targets"], scoped["integration_targets"])
        self.assertNotIn("Node_C", json.dumps(scoped))
        self.assertNotIn("Node_D", json.dumps(scoped))
        self.assertNotIn("Node_E", json.dumps(scoped))

    def test_partial_relations_require_baseline_and_track_renamed_message_identity(self):
        with self.assertRaises(HTTPException) as error:
            _partner_relation_baseline({"messages": []}, "PARTIAL")
        self.assertEqual(error.exception.status_code, 422)

        renamed = {
            "collaboration": {
                "format": "interfy-partner-v1",
                "base_messages": [{
                    "struct_name": "T_ORIGINAL", "interfy_id": 42,
                    "tx_targets": ["Node_A"], "rx_targets": ["Node_B"],
                }],
            },
            "messages": [{"struct_name": "T_RENAMED", "interfy_id": 42}],
        }
        baseline = _partner_relation_baseline(renamed, "PARTIAL")
        self.assertEqual(baseline["t_renamed"]["tx_targets"], ["Node_A"])
        self.assertEqual(baseline["t_renamed"]["rx_targets"], ["Node_B"])

    def test_scoped_partner_relation_modes_and_new_nodes(self):
        c = IntegrationTarget(project_id=self.project.id, name="Node_C")
        d = IntegrationTarget(project_id=self.project.id, name="Node_D")
        self.db.add_all([c, d])
        self.db.flush()
        self.db.add_all([
            MessageTxTargetItem(message_id=self.sent.id, target_id=c.id),
            MessageRxTargetItem(message_id=self.sent.id, target_id=self.b.id),
            MessageRxTargetItem(message_id=self.sent.id, target_id=d.id),
        ])
        self.db.commit()

        original = json.loads(export_project_json(self.project.id, self.db, self.user).body)
        pack = build_partner_package(
            original, ["Node_A", "Node_B"], project_id=self.project.id, restrict_relations=True,
        )
        edited = next(m for m in pack["messages"] if m["struct_name"] == "T_SENT")
        self.assertEqual(edited["tx_targets"], ["Node_A"])
        self.assertEqual(edited["rx_targets"], ["Node_B"])
        edited["rx_targets"] = ["Node_F"]  # B removed; F added in offline editor
        pack["integration_targets"].append({"name": "Node_F", "description": "Partner created node"})

        old_messages = _load_existing_messages(self.db, self.project.id)
        baseline = _partner_relation_baseline(pack, "PARTIAL")
        partial = _prepare_partial_messages(
            old_messages, [edited], "REPLACE", "REPLACE", "PARTIAL", baseline,
        )[0]
        self.assertEqual(partial["tx_targets"], ["Node_A", "Node_C"])
        self.assertEqual(partial["rx_targets"], ["Node_D", "Node_F"])

        ignored = _prepare_partial_messages(
            old_messages, [edited], "REPLACE", "REPLACE", "IGNORE",
        )[0]
        self.assertEqual(ignored["rx_targets"], ["Node_B", "Node_D"])
        replaced = _prepare_partial_messages(
            old_messages, [edited], "REPLACE", "REPLACE", "REPLACE",
        )[0]
        self.assertEqual(replaced["rx_targets"], ["Node_F"])

        upload = UploadFile(
            filename="partner.json",
            file=io.BytesIO(json.dumps(pack, ensure_ascii=False).encode("utf-8")),
        )
        result = asyncio.run(apply_partial_update(
            self.project.id, file=upload, selected_names='["T_SENT"]',
            infocode_overrides="{}", field_mode="REPLACE", protocol_mode="REPLACE", relation_mode="PARTIAL",
            db=self.db, current_user=self.user,
        ))
        self.assertEqual(result["updated_count"], 1)
        updated = next(m for m in _load_existing_messages(self.db, self.project.id) if m.id == self.sent.id)
        self.assertEqual({n.name for n in updated.tx_targets}, {"Node_A", "Node_C"})
        self.assertEqual({n.name for n in updated.rx_targets}, {"Node_D", "Node_F"})
        self.assertIsNotNone(self.db.query(IntegrationTarget).filter_by(project_id=self.project.id, name="Node_F").first())
        # Reapplying the same delta must not add duplicate nodes or relationships.
        same_again = _prepare_partial_messages(
            _load_existing_messages(self.db, self.project.id), [edited],
            "REPLACE", "REPLACE", "PARTIAL", baseline,
        )[0]
        self.assertEqual(same_again["rx_targets"], ["Node_D", "Node_F"])



    def test_optional_unlinked_struct_and_referenced_child_are_in_partner_json(self):
        extra = Message(
            project_id=self.project.id, name="Orphan", struct_name="T_ORPHAN",
            period="비주기", definition_type="STRUCT",
        )
        child = Message(
            project_id=self.project.id, name="Sub", struct_name="T_CHILD",
            period="비주기", definition_type="STRUCT",
        )
        self.db.add_all([extra, child])
        self.db.flush()
        self.db.add(MessageField(
            message_id=extra.id, name="child", variable_name="child",
            type="T_CHILD", type_kind="MESSAGE", ref_message_id=child.id,
            order_index=1,
        ))
        self.db.commit()
        plain = export_partner_package(
            self.project.id, PartnerExportRequest(target_ids=[self.a.id]),
            db=self.db, current_user=self.user,
        )
        self.assertNotIn("T_ORPHAN", {m["struct_name"] for m in json.loads(plain.body)["messages"]})

        response = export_partner_package(
            self.project.id,
            PartnerExportRequest(target_ids=[self.a.id], extra_message_ids=[extra.id]),
            db=self.db, current_user=self.user,
        )
        package = json.loads(response.body)
        names = {m["struct_name"] for m in package["messages"]}
        self.assertTrue({"T_SENT", "T_SHARED", "T_ORPHAN", "T_CHILD"}.issubset(names))
        self.assertEqual(package["collaboration"]["base_messages"], package["messages"])
        with self.assertRaises(HTTPException) as error:
            export_partner_package(
                self.project.id, PartnerExportRequest(
                    target_ids=[self.a.id], extra_message_ids=[999999],
                ), db=self.db, current_user=self.user,
            )
        self.assertEqual(error.exception.status_code, 422)

    def test_partner_system_configuration_contains_only_selected_node_settings(self):
        other_node = IntegrationTarget(project_id=self.project.id, name="Node_SECRET")
        self.db.add(other_node)
        self.db.flush()
        self.db.add_all([
            SystemNodeProfile(project_id=self.project.id, node_id=self.a.id,
                              device_id=7, hostname="A-HOST", hardware_name="HW-A"),
            SystemNodeProfile(project_id=self.project.id, node_id=other_node.id,
                              device_id=999, hostname="SECRET-HOST"),
        ])
        self.db.flush()
        a_ip = SystemIpAssignment(
            project_id=self.project.id, node_id=self.a.id,
            interface_name="eth0", ip_address="192.168.50.10",
            is_reserved=False, note="a-link",
        )
        b_ip = SystemIpAssignment(
            project_id=self.project.id, node_id=self.b.id,
            interface_name="eth1", ip_address="192.168.50.20",
            is_reserved=False, note="b-link",
        )
        secret_ip = SystemIpAssignment(
            project_id=self.project.id, node_id=other_node.id,
            interface_name="eth0", ip_address="10.99.0.1",
            is_reserved=False, note="secret-link",
        )
        self.db.add_all([a_ip, b_ip, secret_ip])
        self.db.flush()
        a_port = SystemPortBinding(
            project_id=self.project.id, ip_assignment_id=a_ip.id,
            protocol="TCP", port_mode="FIXED", port=15010, description="Status",
        )
        b_port = SystemPortBinding(
            project_id=self.project.id, ip_assignment_id=b_ip.id,
            protocol="TCP", port_mode="AUTO", port=None, description="Dynamic",
        )
        secret_port = SystemPortBinding(
            project_id=self.project.id, ip_assignment_id=secret_ip.id,
            protocol="TCP", port_mode="FIXED", port=9999, description="Secret",
        )
        self.db.add_all([a_port, b_port, secret_port])
        self.db.flush()
        self.db.add_all([
            SystemTransportConnection(
                project_id=self.project.id, server_ip_id=a_ip.id,
                client_ip_id=b_ip.id, server_port=15010, client_port=None,
                server_binding_id=a_port.id, client_binding_id=b_port.id,
                protocol="TCP", note="A-B",
            ),
            SystemTransportConnection(
                project_id=self.project.id, server_ip_id=a_ip.id,
                client_ip_id=secret_ip.id, server_port=15010, client_port=9999,
                server_binding_id=a_port.id, client_binding_id=secret_port.id,
                protocol="TCP", note="A-SECRET",
            ),
        ])
        self.db.commit()

        response = export_partner_package(
            self.project.id,
            PartnerExportRequest(
                target_ids=[self.a.id, self.b.id], restrict_relations=True,
            ), db=self.db, current_user=self.user,
        )
        package = json.loads(response.body)
        config = package["system_configuration"]
        self.assertTrue(config["readonly"])
        self.assertEqual({n["name"] for n in config["nodes"]}, {"Node_A", "Node_B"})
        self.assertEqual(next(n["device_id"] for n in config["nodes"] if n["name"] == "Node_A"), 7)
        self.assertEqual({ip["ip_address"] for ip in config["ip_assignments"]},
                         {"192.168.50.10", "192.168.50.20"})
        self.assertEqual({b["port_mode"] for b in config["port_bindings"]}, {"FIXED", "AUTO"})
        # Both visible endpoints keep full communication details.
        # Connections to unselected peers still appear, but are masked.
        self.assertEqual(len(config["connections"]), 2)
        visible = next(c for c in config["connections"] if c["client_node_name"] == "Node_B")
        self.assertEqual(visible["note"], "A-B")
        self.assertEqual(visible["client_ip"], "192.168.50.20")
        self.assertEqual(visible["client_port_mode"], "AUTO")
        masked = next(c for c in config["connections"] if c["client_node_name"] == "선택 범위 외")
        self.assertEqual(masked["server_node_name"], "Node_A")
        self.assertEqual(masked["server_ip"], "192.168.50.10")
        self.assertEqual(masked["client_ip"], "비공개")
        self.assertIsNone(masked["client_ip_id"])
        self.assertIsNone(masked["client_binding_id"])
        self.assertIsNone(masked["client_node_id"])
        self.assertIsNone(masked["client_port"])
        self.assertEqual(masked["note"], "")
        self.assertNotIn("is_reserved", config["ip_assignments"][0])
        serialized = json.dumps(config)
        for hidden in ["Node_SECRET", "SECRET-HOST", "10.99.0.1", "9999", "A-SECRET"]:
            self.assertNotIn(hidden, serialized)

        # When exporting just Node_A, both outbound connections must show up.
        # A normal package includes peer endpoint details needed for integration.
        unfiltered = json.loads(export_partner_package(
            self.project.id,
            PartnerExportRequest(target_ids=[self.a.id]),
            db=self.db, current_user=self.user,
        ).body)["system_configuration"]
        self.assertEqual({n["name"] for n in unfiltered["nodes"]}, {"Node_A"})
        self.assertEqual(len(unfiltered["connections"]), 2)
        self.assertEqual(
            {c["client_node_name"] for c in unfiltered["connections"]},
            {"Node_B", "Node_SECRET"},
        )
        self.assertIn("10.99.0.1", {c["client_ip"] for c in unfiltered["connections"]})

        # Restricting only Node_A must not silently drop its outgoing links.
        # Details belonging to Node_B and SECRET are masked in this package.
        restricted_server = json.loads(export_partner_package(
            self.project.id,
            PartnerExportRequest(target_ids=[self.a.id], restrict_relations=True),
            db=self.db, current_user=self.user,
        ).body)["system_configuration"]
        self.assertEqual(len(restricted_server["connections"]), 2)
        self.assertEqual(
            {c["client_node_name"] for c in restricted_server["connections"]},
            {"선택 범위 외"},
        )
        self.assertTrue(all(c["server_ip"] == "192.168.50.10" for c in restricted_server["connections"]))
        self.assertTrue(all(c["client_ip"] == "비공개" for c in restricted_server["connections"]))
        self.assertTrue(all(c["note"] == "" for c in restricted_server["connections"]))
        self.assertNotIn("192.168.50.20", json.dumps(restricted_server))
        self.assertNotIn("10.99.0.1", json.dumps(restricted_server))

        # Restricted Node_B-only export should retain incoming A->B but
        # hide the unselected server endpoint instead of losing the link.
        restricted_client = json.loads(export_partner_package(
            self.project.id,
            PartnerExportRequest(target_ids=[self.b.id], restrict_relations=True),
            db=self.db, current_user=self.user,
        ).body)["system_configuration"]
        self.assertEqual(len(restricted_client["connections"]), 1)
        incoming = restricted_client["connections"][0]
        self.assertEqual(incoming["server_node_name"], "선택 범위 외")
        self.assertEqual(incoming["server_ip"], "비공개")
        self.assertIsNone(incoming["server_port"])
        self.assertEqual(incoming["client_node_name"], "Node_B")
        self.assertEqual(incoming["client_ip"], "192.168.50.20")



if __name__ == "__main__":
    unittest.main()
