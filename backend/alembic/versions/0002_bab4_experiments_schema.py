"""FASE 0: kolom baru iot_telemetry & translations, serta tabel eksperimen Bab 4.

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-08
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

JSONType = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")
UUIDType = sa.String(36).with_variant(postgresql.UUID(as_uuid=True), "postgresql")


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)

    # 1. iot_telemetry: buat tabel bila belum ada (0001 belum memuatnya), lalu tambah kolom FASE 0
    if not inspector.has_table("iot_telemetry"):
        op.create_table(
            "iot_telemetry",
            sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
            sa.Column("translation_id", sa.Integer(), sa.ForeignKey("translations.id"), nullable=True),
            sa.Column("device_id", sa.String(64), nullable=False, server_default="esp32-sibi-01"),
            sa.Column("actual_distance_cm", sa.Float(), nullable=True),
            sa.Column("measured_distance_cm", sa.Float(), nullable=True),
            sa.Column("distance_in_range", sa.Boolean(), nullable=True),
            sa.Column("led_indicator_status", sa.String(32), nullable=True),
            sa.Column("light_condition", sa.String(32), nullable=True),
            sa.Column("measured_lux", sa.Float(), nullable=True),
            sa.Column("lux_threshold", sa.Float(), nullable=True),
            sa.Column("helper_led_status", sa.String(32), nullable=True),
            sa.Column("target_letter", sa.String(1), nullable=True),
            sa.Column("predicted_letter", sa.String(1), nullable=True),
            sa.Column("confidence", sa.Float(), nullable=True),
            sa.Column("speaker_output", sa.String(64), nullable=True),
            sa.Column("vibration_pattern", sa.String(32), nullable=True),
            sa.Column("is_output_matched", sa.Boolean(), nullable=True),
            sa.Column("api_latency_ms", sa.Float(), nullable=True),
            sa.Column("wifi_latency_ms", sa.Float(), nullable=True),
            sa.Column("actuation_latency_ms", sa.Float(), nullable=True),
            sa.Column("total_e2e_ms", sa.Float(), nullable=True),
            sa.Column("is_simulated", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("adc_raw", sa.Integer(), nullable=True),
            sa.Column("rssi_dbm", sa.Integer(), nullable=True),
            sa.Column("t0_ms", sa.Float(), nullable=True),
            sa.Column("t1_ms", sa.Float(), nullable=True),
            sa.Column("t2_ms", sa.Float(), nullable=True),
            sa.Column("t3_ms", sa.Float(), nullable=True),
            sa.Column("route", sa.String(16), nullable=True),
            sa.Column("run_id", UUIDType, nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
        )
    else:
        existing_cols = {c["name"] for c in inspector.get_columns("iot_telemetry")}
        new_iot_cols = [
            ("is_simulated", sa.Column("is_simulated", sa.Boolean(), nullable=False, server_default=sa.false())),
            ("adc_raw", sa.Column("adc_raw", sa.Integer(), nullable=True)),
            ("rssi_dbm", sa.Column("rssi_dbm", sa.Integer(), nullable=True)),
            ("t0_ms", sa.Column("t0_ms", sa.Float(), nullable=True)),
            ("t1_ms", sa.Column("t1_ms", sa.Float(), nullable=True)),
            ("t2_ms", sa.Column("t2_ms", sa.Float(), nullable=True)),
            ("t3_ms", sa.Column("t3_ms", sa.Float(), nullable=True)),
            ("route", sa.Column("route", sa.String(16), nullable=True)),
            ("run_id", sa.Column("run_id", UUIDType, nullable=True)),
        ]
        for col_name, col_obj in new_iot_cols:
            if col_name not in existing_cols:
                op.add_column("iot_telemetry", col_obj)

    # Tandai data simulator lama (device_id berawalan ESP32-SIBI-S) tanpa menghapus baris
    op.execute(
        sa.text(
            "UPDATE iot_telemetry SET is_simulated = :val WHERE device_id LIKE 'ESP32-SIBI-S%'"
        ).bindparams(val=True)
    )

    # 2. translations: tambah inference_ms, req_bytes, resp_bytes (nullable)
    trans_cols = {c["name"] for c in inspector.get_columns("translations")}
    for col_name, col_obj in [
        ("inference_ms", sa.Column("inference_ms", sa.Float(), nullable=True)),
        ("req_bytes", sa.Column("req_bytes", sa.Integer(), nullable=True)),
        ("resp_bytes", sa.Column("resp_bytes", sa.Integer(), nullable=True)),
    ]:
        if col_name not in trans_cols:
            op.add_column("translations", col_obj)

    # 3. experiment_runs
    op.create_table(
        "experiment_runs",
        sa.Column("id", UUIDType, primary_key=True),
        sa.Column("kind", sa.String(32), nullable=False),
        sa.Column("label", sa.String(128), nullable=False),
        sa.Column("subject", sa.String(64), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("started_at", sa.DateTime(), nullable=False),
        sa.Column("ended_at", sa.DateTime(), nullable=True),
    )

    # 4. experiment_samples
    op.create_table(
        "experiment_samples",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("run_id", UUIDType, sa.ForeignKey("experiment_runs.id"), nullable=False),
        sa.Column("seq", sa.Integer(), nullable=False),
        sa.Column("payload", JSONType, nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )

    # 5. benchmark_runs
    op.create_table(
        "benchmark_runs",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("route", sa.String(32), nullable=False),
        sa.Column("n", sa.Integer(), nullable=False),
        sa.Column("mean_e2e_ms", sa.Float(), nullable=True),
        sa.Column("p50_ms", sa.Float(), nullable=True),
        sa.Column("p95_ms", sa.Float(), nullable=True),
        sa.Column("mean_infer_ms", sa.Float(), nullable=True),
        sa.Column("p5_infer_ms", sa.Float(), nullable=True),
        sa.Column("p95_infer_ms", sa.Float(), nullable=True),
        sa.Column("source", sa.String(16), nullable=False),
        sa.Column("raw_csv_path", sa.String(255), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )

    # 6. reliability_events
    op.create_table(
        "reliability_events",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("run_id", UUIDType, nullable=True),
        sa.Column("scenario", sa.String(8), nullable=False),
        sa.Column("seq", sa.Integer(), nullable=False),
        sa.Column("outcome", sa.String(16), nullable=False),
        sa.Column("http_code", sa.Integer(), nullable=True),
        sa.Column("rssi_dbm", sa.Integer(), nullable=True),
        sa.Column("error_pattern_played", sa.Boolean(), nullable=True),
        sa.Column("ready_after_ms", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )

    # 7. panduan_samples + 2 indeks unik parsial
    op.create_table(
        "panduan_samples",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("run_id", UUIDType, nullable=False),
        sa.Column("condition", sa.String(16), nullable=False),
        sa.Column("letter", sa.String(1), nullable=False),
        sa.Column("rep", sa.Integer(), nullable=False),
        sa.Column("lux_ref", sa.Float(), nullable=True),
        sa.Column("distance_sensor_cm", sa.Float(), nullable=True),
        sa.Column("distance_ref_cm", sa.Float(), nullable=True),
        sa.Column("lux_level", sa.String(32), nullable=True),
        sa.Column("detected", sa.Boolean(), nullable=False),
        sa.Column("predicted", sa.String(1), nullable=True),
        sa.Column("confidence", sa.Float(), nullable=True),
        sa.Column("translation_id", sa.Integer(), sa.ForeignKey("translations.id"), nullable=True),
        sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index(
        "uq_panduan_non_ambang",
        "panduan_samples",
        ["run_id", "condition", "letter", "rep"],
        unique=True,
        postgresql_where=sa.text("condition != 'ambang' AND is_deleted = false"),
        sqlite_where=sa.text("condition != 'ambang' AND is_deleted = 0"),
    )
    op.create_index(
        "uq_panduan_ambang",
        "panduan_samples",
        ["run_id", "distance_ref_cm", "lux_level", "letter", "rep"],
        unique=True,
        postgresql_where=sa.text("condition = 'ambang' AND is_deleted = false"),
        sqlite_where=sa.text("condition = 'ambang' AND is_deleted = 0"),
    )


def downgrade() -> None:
    op.drop_index("uq_panduan_ambang", table_name="panduan_samples")
    op.drop_index("uq_panduan_non_ambang", table_name="panduan_samples")
    op.drop_table("panduan_samples")
    op.drop_table("reliability_events")
    op.drop_table("benchmark_runs")
    op.drop_table("experiment_samples")
    op.drop_table("experiment_runs")

    with op.batch_alter_table("translations") as batch_op:
        batch_op.drop_column("resp_bytes")
        batch_op.drop_column("req_bytes")
        batch_op.drop_column("inference_ms")

    with op.batch_alter_table("iot_telemetry") as batch_op:
        for col in (
            "run_id",
            "route",
            "t3_ms",
            "t2_ms",
            "t1_ms",
            "t0_ms",
            "rssi_dbm",
            "adc_raw",
            "is_simulated",
        ):
            batch_op.drop_column(col)
