# OCI boot backup policy — execution record and CLI reference

The quota, daily policy and active A1 boot-volume assignment were applied on
2026-09-17 using local OCI CLI3.93.0 with temporary `security_token` authentication.
**Cloud Shell was not used for these operations.** The first manual baseline was
independently read back in **AVAILABLE** state.

## Current verified state

- The CLI inventory traversed the root and all non-deleted compartments; this
  tenancy currently has only the root compartment. Its only subscribed region and
  home region are Chuncheon (`ap-chuncheon-1`). Inventory found two boot volumes
  totaling 94GB, zero block volumes, and zero combined boot/block backups before
  the first baseline request. This supersedes the earlier root-only UI count.
- Quota `timing-free-backups-chuncheon-5` was created and independently read back
  as **ACTIVE**, with the exact statement:
  `set block-storage quota backup-count to 5 in tenancy where request.region = ap-chuncheon-1`.
- Policy `timing-shared-a1-daily-19utc-retain2d` was created and read back with one
  incremental daily schedule at 19:00 UTC, `STRUCTURED` offset and 172800-second
  retention. Cross-region copying, retention locking and deletion prevention are
  not enabled. No legal hold was requested.
- Assignment creation and a separate assignment GET matched this policy to the
  verified 47GB boot volume of `instance-20260707-0953` only (active A1, 1 OCPU/6GB).
  The other instance's boot volume was not assigned this policy.
- Baseline `timing-shared-a1-oci-baseline-20260917` was requested at
  `2026-09-17T06:14:21.656Z` and created at `2026-09-17T06:14:25.062Z`.
  A separate GET confirmed **AVAILABLE** and the exact source A1 boot-volume ID.
  It is one manual incremental backup of the 47GB volume, with 16GB unique size,
  no configured expiry and no legal hold. Keep this single identified baseline;
  do not issue another creation request.
- The final complete backup recount returned **one backup total: one AVAILABLE
  boot backup and zero block backups**. All inventory calls succeeded. The matching
  quota and backup policy were each present once; the combined count is within five.
  The pre-creation zero count above remains historical.

Protected resource IDs and responses are under
`/Users/leemae/oci-migration-staging/cloud-retirement-20260917/`:
`quota-created.json`, `quota-verified.json`, `policy-created.json`,
`policy-verified.json`, `assignment-created.json`, `assignment-verified.json`, and
`baseline-created.json`, and `baseline-status.json`. Complete inventory evidence is under
`/Users/leemae/oci-migration-staging/inventory/20260917T060954.399098Z-core/` and
`/Users/leemae/oci-migration-staging/inventory/20260917T061019.928781Z-backups/`.
Final recount evidence is
`/Users/leemae/oci-migration-staging/inventory/20260917T061528.288930Z-backups/backups.json`.
Do not copy credentials, raw metadata or these private response files into Git.

The detailed command blocks below remain a reference, **not a command sequence to
rerun against these existing resources**. Reuse the recorded IDs and GET the
existing quota/policy/assignment/baseline when verifying; inspect an uncertain
creation response before any retry. Existing logical PostgreSQL/Redis backups are
separate resources. This record covers OCI only; AWS resource/account retirement
is being handled directly by the user and was not performed by these operations.

OCI documents AES-256 encryption at rest for volume backups. The verified baseline
has `kms-key-id: null`, so it uses Oracle-managed encryption rather than a selected
customer Vault key; the response has no `isEncrypted` field and none is invented
here. [OCI backup encryption](https://docs.oracle.com/en-us/iaas/Content/Block/Concepts/blockvolumebackups.htm)
This boot snapshot is crash-consistent. A full boot-volume restore was not tested
because starting a duplicate trading host could start a second live bot. The
successful offline PostgreSQL/Redis logical restore is separate evidence.

Use one authenticated operator and inspect each step before the next. The setup
example below is the originally prepared Cloud Shell variant; local CLI operation
must instead explicitly select its private config/profile and `--auth security_token`.
Do not print configuration files, tokens, environment dumps or debug output.
No OCIDs are embedded in the templates: obtain actual IDs from the protected
evidence and verified current resources. `nsmae0127` is a tenancy name, not an OCID.

## 1. Read the current tenancy without displaying credentials

Cloud Shell documents `OCI_TENANCY`. The fallback reads only the tenancy field from
the currently selected CLI config/profile; it never reads a token or key file.
Do not change the existing authentication mode. [Cloud Shell SDK example](https://docs.oracle.com/en-us/iaas/Content/API/Concepts/cloudshellquickstart_dotnet.htm)

```bash
set +x
set -euo pipefail
umask 077
TIMING_REGION=ap-chuncheon-1
TIMING_WORK=$(mktemp -d "$HOME/timing-boot-backup.XXXXXX")
TIMING_TENANCY=$(python3 - <<'PY'
import configparser, os
value = os.environ.get('OCI_TENANCY', '')
if not value:
    config = configparser.ConfigParser(interpolation=None)
    config.read(os.path.expanduser(os.environ.get('OCI_CLI_CONFIG_FILE', '~/.oci/config')))
    value = config.get(os.environ.get('OCI_CLI_PROFILE', 'DEFAULT'), 'tenancy', fallback='')
if not value.startswith('ocid1.tenancy.'):
    raise SystemExit('Tenancy OCID unavailable; inspect selected Cloud Shell profile privately')
print(value)
PY
)
ocir() { oci --region "$TIMING_REGION" "$@"; }
ocir iam tenancy get --tenancy-id "$TIMING_TENANCY" > "$TIMING_WORK/tenancy.json"
ocir iam region-subscription list --tenancy-id "$TIMING_TENANCY" --all > "$TIMING_WORK/regions.json"
jq '.data | {name, homeRegionKey: .["home-region-key"]}' "$TIMING_WORK/tenancy.json"
jq '.data[] | {region: .["region-name"], home: .["is-home-region"]}' "$TIMING_WORK/regions.json"
```

Confirm the intended tenancy and that Chuncheon is its home region before applying
the free-backup plan. This regional policy does not restrict other regions.

## 2. Count both backup types across every compartment

The root must be added explicitly to the subtree list. `ANY` avoids returning only
accessible compartments; any subsequent authorization/listing failure means the
inventory is incomplete, **not zero**. Count pending/creating/terminating backups
too; exclude only `TERMINATED`. [Compartment listing](https://docs.oracle.com/en-us/iaas/tools/oci-cli/latest/oci_cli_docs/cmdref/iam/compartment/list.html),
[boot backup listing](https://docs.oracle.com/en-us/iaas/tools/oci-cli/latest/oci_cli_docs/cmdref/bv/boot-volume-backup/list.html)

```bash
ocir iam compartment list --compartment-id "$TIMING_TENANCY" \
  --compartment-id-in-subtree true --access-level ANY --all > "$TIMING_WORK/compartments.json"
jq -r --arg root "$TIMING_TENANCY" \
  '([.data[] | select(.["lifecycle-state"] != "DELETED") | .id] + [$root]) | unique[]' \
  "$TIMING_WORK/compartments.json" > "$TIMING_WORK/compartment-ids.txt"
timing_index=0
while IFS= read -r timing_compartment; do
  timing_index=$((timing_index + 1))
  ocir bv boot-volume-backup list --compartment-id "$timing_compartment" --all \
    > "$TIMING_WORK/boot-$timing_index.json"
  ocir bv backup list --compartment-id "$timing_compartment" --all \
    > "$TIMING_WORK/block-$timing_index.json"
  jq -e '.data | type == "array"' "$TIMING_WORK/boot-$timing_index.json" > /dev/null
  jq -e '.data | type == "array"' "$TIMING_WORK/block-$timing_index.json" > /dev/null
done < "$TIMING_WORK/compartment-ids.txt"
jq -s '[.[].data[] | select(.["lifecycle-state"] != "TERMINATED")] | length' \
  "$TIMING_WORK"/boot-*.json "$TIMING_WORK"/block-*.json
```

Inspect existing backups and policies before creation; do not delete unrelated
backups or assume a zero count from the earlier root-only UI observation.

## 3. Cap the combined regional backup count at five

`block-storage` / `backup-count` is the documented **combined boot+block** regional
quota. The following statement applies across the tenancy's compartments in
Chuncheon. It limits new allocation; it does not clean up existing backups or cap
spending in other services/regions. [Block Volume quotas](https://docs.oracle.com/en-us/iaas/Content/Quotas/Concepts/resourcequotas_topic-Block_Volume_Quotas.htm),
[regional tenancy syntax](https://docs.oracle.com/en-us/iaas/Content/Quotas/Concepts/sample_quotas.htm)

```bash
ocir limits quota list --compartment-id "$TIMING_TENANCY" --all > "$TIMING_WORK/existing-quotas.json"
cat > "$TIMING_WORK/quota-statements.json" <<'JSON'
["set block-storage quota backup-count to 5 in tenancy where request.region = ap-chuncheon-1"]
JSON
```

After inspecting existing quotas, create only if no matching quota already exists.
If a prior attempt timed out, inspect by name/ID before retrying. Preserve more
restrictive existing quotas. [Quota create command](https://docs.oracle.com/en-us/iaas/tools/oci-cli/latest/oci_cli_docs/cmdref/limits/quota/create.html)

```bash
ocir limits quota create --compartment-id "$TIMING_TENANCY" \
  --name timing-free-backups-chuncheon-5 \
  --description 'Cap combined boot and block backups at five in Chuncheon' \
  --statements "file://$TIMING_WORK/quota-statements.json" > "$TIMING_WORK/quota-created.json"
TIMING_QUOTA=$(jq -er '.data.id' "$TIMING_WORK/quota-created.json")
ocir limits quota get --quota-id "$TIMING_QUOTA" > "$TIMING_WORK/quota-verified.json"
```

Verify the returned statement and lifecycle state. The optional Limits
`resource-availability get` API is not supported for every limit; a 404 is unknown,
not zero usage. Confirm the live CLI's `--help` and limit definitions before adding
that optional check; it is not necessary to invent an unsupported availability query.

## 4. Verify the one active A1 boot volume and existing assignment

Set these three variables only from verified instance details: `TIMING_INSTANCE`,
`TIMING_COMPARTMENT`, `TIMING_AD`. Check instance name `instance-20260707-0953`,
RUNNING state, `VM.Standard.A1.Flex`, 1 OCPU/6GB and its attached boot volume.
Do not select the second, unused machine by display name alone.
[Boot attachments](https://docs.oracle.com/en-us/iaas/tools/oci-cli/latest/oci_cli_docs/cmdref/compute/boot-volume-attachment/list.html)

```bash
: "${TIMING_INSTANCE:?Set the verified active instance OCID}"
: "${TIMING_COMPARTMENT:?Set its compartment OCID}"
: "${TIMING_AD:?Set its availability domain}"
ocir compute instance get --instance-id "$TIMING_INSTANCE" > "$TIMING_WORK/instance.json"
ocir compute boot-volume-attachment list --instance-id "$TIMING_INSTANCE" \
  --compartment-id "$TIMING_COMPARTMENT" --availability-domain "$TIMING_AD" --all \
  > "$TIMING_WORK/boot-attachments.json"
TIMING_BOOT_VOLUME=$(jq -er \
  '[.data[] | select(.["lifecycle-state"] == "ATTACHED")] | if length == 1 then .[0]["boot-volume-id"] else error("Expected one attached boot volume") end' \
  "$TIMING_WORK/boot-attachments.json")
ocir bv boot-volume get --boot-volume-id "$TIMING_BOOT_VOLUME" > "$TIMING_WORK/boot-volume.json"
ocir bv volume-backup-policy-assignment get-volume-backup-policy-asset-assignment \
  --asset-id "$TIMING_BOOT_VOLUME" > "$TIMING_WORK/existing-assignment.json"
```

Privately verify the returned 47GB boot-volume identity and compartment. If an
assignment exists, inspect its policy and stop before replacing it: assignment
creation **silently unassigns an existing policy**. [Assignment semantics](https://docs.oracle.com/en-us/iaas/tools/oci-cli/latest/oci_cli_docs/cmdref/bv/volume-backup-policy-assignment/create.html)

## 5. Daily incremental policy at 19:00 UTC, two-day retention

The schedule is 04:00 Korea time, after the 18:00 UTC logical database backup.
`STRUCTURED` makes `hourOfDay` effective; retention is 172800 seconds. No cross-region
copy, retention lock or legal hold is enabled. This is time-based retention, not a
guarantee of exactly two objects during backup/deletion overlap.
[Schedule fields](https://docs.oracle.com/en-us/iaas/tools/python/latest/api/core/models/oci.core.models.VolumeBackupSchedule.html)

```bash
cat > "$TIMING_WORK/schedules.json" <<'JSON'
[{"period":"ONE_DAY","backupType":"INCREMENTAL","offsetType":"STRUCTURED","hourOfDay":19,"timeZone":"UTC","retentionSeconds":172800}]
JSON
ocir bv volume-backup-policy list --compartment-id "$TIMING_COMPARTMENT" --all \
  > "$TIMING_WORK/existing-policies.json"
```

Inspect for an already-created matching policy before executing the creation below.
For an installed CLI schema check, `oci bv volume-backup-policy create
--generate-param-json-input schedules` emits a **sample only**; it does not create or
validate an actual policy. Do not submit the sample unchanged.
[Policy create command](https://docs.oracle.com/en-us/iaas/tools/oci-cli/latest/oci_cli_docs/cmdref/bv/volume-backup-policy/create.html)

```bash
ocir bv volume-backup-policy create --compartment-id "$TIMING_COMPARTMENT" \
  --display-name timing-shared-a1-daily-19utc-retain2d \
  --schedules "file://$TIMING_WORK/schedules.json" > "$TIMING_WORK/policy-created.json"
TIMING_POLICY=$(jq -er '.data.id' "$TIMING_WORK/policy-created.json")
ocir bv volume-backup-policy get --policy-id "$TIMING_POLICY" > "$TIMING_WORK/policy-verified.json"
ocir bv volume-backup-policy-assignment create --asset-id "$TIMING_BOOT_VOLUME" \
  --policy-id "$TIMING_POLICY" > "$TIMING_WORK/assignment-created.json"
ocir bv volume-backup-policy-assignment get-volume-backup-policy-asset-assignment \
  --asset-id "$TIMING_BOOT_VOLUME" > "$TIMING_WORK/assignment-verified.json"
```

Verify exact asset/policy IDs and returned schedule. Apply this policy only to the
active A1 boot volume, not the second instance or every volume in the compartment.

## 6. Create one initial baseline and verify AVAILABLE

Recount first and leave room under five for the manual baseline and scheduled
rotation. A manual backup does not inherit this policy's two-day expiry; keep one
identified baseline and review its retention later rather than creating repeated
manual copies. Do not automatically delete it during setup.

```bash
ocir bv boot-volume-backup create --boot-volume-id "$TIMING_BOOT_VOLUME" \
  --display-name timing-shared-a1-oci-baseline-20260917 --type INCREMENTAL \
  > "$TIMING_WORK/baseline-created.json"
TIMING_BASELINE=$(jq -er '.data.id' "$TIMING_WORK/baseline-created.json")
ocir bv boot-volume-backup get --boot-volume-backup-id "$TIMING_BASELINE" \
  > "$TIMING_WORK/baseline-status.json"
jq '.data | {id, state: .["lifecycle-state"], bootVolume: .["boot-volume-id"], created: .["time-created"]}' \
  "$TIMING_WORK/baseline-status.json"
```

Creation acceptance is not completion. Recheck this same ID later until AVAILABLE;
do not repeat `create` while it is REQUEST_RECEIVED/CREATING or after a timeout.
Record ID, AVAILABLE state, encryption/schedule/assignment evidence and fresh
combined count before claiming off-host protection is complete.
[Boot backup create/state reference](https://docs.oracle.com/en-us/iaas/tools/oci-cli/latest/oci_cli_docs/cmdref/bv/boot-volume-backup/create.html)

The live boot snapshot is crash-consistent, not an atomic application-level snapshot
of PostgreSQL plus Redis. Retain the tested logical exports inside the boot volume
and the protected off-host migration copies. [Boot backup semantics](https://docs.oracle.com/en-us/iaas/Content/Block/Concepts/bootvolumebackups.htm)

## Validation status

The reference blocks passed local Bash syntax and JSON structure checks. The
operator subsequently used local OCI CLI3.93.0 to complete the inventory and
quota/policy/assignment creation plus independent GET verification described above.
The first baseline also passed a separate **AVAILABLE** GET verification with the
correct source boot-volume ID. The final all-compartment recount passed with one
AVAILABLE boot backup and zero block backups. No full boot restore or duplicate host was started.
Do not repeat `create`; retain and inspect the existing resource IDs.
The command names and schedule/quota fields were checked against official CLI/SDK
documentation and installed CLI help. Failed permission/schema checks remain
unknown rather than successful zero-result inventories. Future CLI differences
require checking that installed command's `--help`, not guessing replacements.
