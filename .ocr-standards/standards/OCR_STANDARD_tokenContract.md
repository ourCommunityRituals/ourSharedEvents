# Token Contract Standard — OCR Org-Level

> **Status:** PROPOSED (follows ADR-018 Decision 12, 8 Dec 2026). It becomes binding when this PR is merged by a human.
> **Applies to:** the identity service on each side of the wall (OSE side, OW side) and every app that accepts its tokens.
> **Decision behind it:** ADR-018 (two sign-ins, never joined; an opaque id, a brand and a role only). Requirements R1, R2, R9, R10 are tested by the fixtures below.
> **Not covered:** how a person signs in (R3, R5, R6, R11, R12), cookies (R4), and the credentials between apps (R13). This standard is only the token.

**One idea:** each side issues its own token, and the contract is written once so both sides' tests check the same wall. A token is valid on one side only. No fixture in section 4 may ever be accepted by an app on the other side.

## 1. The token

A signed JSON Web Token. Each side has its own issuer, its own keys and its own audiences. Names in `<>` are set in that side's config, never in this document.

| Part | Rule |
|---|---|
| `alg` (header) | One algorithm, `ES256`, pinned by the app. Anything else is refused, including `none` and any symmetric algorithm. The name is exact and case-sensitive: `es256` is refused. The signature is the raw 64-byte form; any other encoding is refused. |
| `kid` (header) | Required. Must name a key in the app's own side key set. A header with a critical-parameter field (`crit`) is refused. A token with an embedded key or a key address in its header (`jwk`, `jku`, `x5u`) is refused. |
| `iss` | The side's identity origin, `<ose-issuer>` or `<ow-issuer>`. An app accepts exactly one issuer. |
| `aud` | One string, exactly one app: OSE side `ose`; OW side `ow`, `oa` or `osr`. An array is refused. |
| `sub` | The opaque id: 128 random bits, hex, one per person per side. Written as 32 lowercase hex characters, from a secure random source, never derived from anything. Never an email or name. Different on each side. |
| `brand` | One brand id, or absent (a person with no brand). Never a list. `brand` and `role` come together: one without the other is refused. |
| `role` | One of `admin`, `junior_admin`, `read_only`, for that brand. Never `super_admin`: staff do not sign in through this token. Absent when there is no brand. |
| `designations` | OW side only; an array of `contributor`, `creator`, `dj`. Person-level, not brand-scoped. Absent on the OSE side. |
| `iat`, `nbf`, `exp` | `exp - iat` is 600 seconds or less. `nbf` is not after `exp`. Clock leeway is zero: the token is expired when `now >= exp`, not yet valid when `now < nbf`, and refused when `iat > now`, so the 600-second limit also bounds how long a token can still be valid. |
| size | The whole token is at most 4096 bytes. |
| `jti` | Required, unique per token. |
| anything else | Refused. The token holds exactly the parts above and nothing more. A claim name that appears twice is refused. |

Also required of the issuer: no token or session id in any log, and no opaque id in any diagnostic log; the opaque id lives only in the append-only audit record (R9, invariant 24).

## 2. What an app does, in this order

Each step has a rule id. On a refusal the caller is told only that the token is not accepted. The app counts the refusal by rule id, with no token content, so an attack shows in operations.

1. `tc.header`: check size, then the header; refuse any header that breaks the `alg`, `kid` or `crit` rule above.
2. `tc.signature`: verify the signature with the key named by `kid`, from the app's own side key set at its pinned address (and no other source).
3. `tc.time`: check `iss`, `aud`, `nbf`, `exp`, `iat` and the 600-second limit against the current time, with zero leeway.
4. `tc.contents`: refuse any claim outside section 1, a duplicate claim name, and any value outside the sets named there.
5. `tc.valid_after`: check the "tokens valid after" time for `sub` (R1). A token whose `iat` is earlier than or equal to it is refused, because at one-second granularity a token minted just before a revocation can share its second. The issuer stamps, then issues new tokens with `iat` at least one second later, from its own clock. The check runs on every request; a cached answer is at most 60 seconds old.
6. `tc.brand`: on any by-id request, compare `brand` to the request's brand and refuse a mismatch (R10).

## 3. Keys

Each side has its own signing secret and custody. Test keys are throwaway, labelled `test-` in their `kid`, generated for the fixtures, and never in any real key set. Each side's tests also check that no production key set contains a `kid` that starts with `test-`. Keys rotate with an overlap: during it, tokens signed by the old and the new key both verify; after it, the old key's tokens are refused. An app never loads the other side's keys.

## 4. Fixtures

Both sides' tests load these cases and sign each with the named test key. `now` is fixed so results never depend on a clock. Test keys: `test-ow-1` and `test-ow-2` (OW side, overlap pair), `test-ose-1` (OSE side), `test-attacker-1` (a key in neither set). All are throwaway (section 3). The `expect` field is what an app **on the named side** must do.

The cases are the fenced block below, between the markers `# fixtures:begin` and `# fixtures:end`. A spoke's test extracts that block.

```yaml
# fixtures:begin
now: 1800000000          # fixed time used by every case
fixtures:
  # ---- accepted ----
  - {id: ow_valid_admin,        side: ow,  key: test-ow-1, header: {alg: ES256, kid: test-ow-1}, claims: {iss: ow-issuer, aud: ow, sub: "a1b2c3d4e5f60718293a4b5c6d7e8f90", brand: brand-a, role: admin, iat: 1799999900, nbf: 1799999900, exp: 1800000400, jti: j1}, request_brand: brand-a, expect: accept}  # pragma: allowlist secret
  - {id: ow_valid_no_brand,     side: ow,  key: test-ow-1, header: {alg: ES256, kid: test-ow-1}, claims: {iss: ow-issuer, aud: ow, sub: "0f1e2d3c4b5a69788796a5b4c3d2e1f0", designations: [contributor, creator], iat: 1799999900, nbf: 1799999900, exp: 1800000400, jti: j2}, expect: accept}  # pragma: allowlist secret
  - {id: ose_valid_junior,      side: ose, key: test-ose-1, header: {alg: ES256, kid: test-ose-1}, claims: {iss: ose-issuer, aud: ose, sub: "11223344556677889900aabbccddeeff", brand: brand-a, role: junior_admin, iat: 1799999900, nbf: 1799999900, exp: 1800000400, jti: j3}, request_brand: brand-a, expect: accept}  # pragma: allowlist secret
  - {id: ow_overlap_old_key,    side: ow,  key: test-ow-1, key_state: overlap, header: {alg: ES256, kid: test-ow-1}, claims: {iss: ow-issuer, aud: ow, sub: "a1b2c3d4e5f60718293a4b5c6d7e8f90", brand: brand-a, role: read_only, iat: 1799999900, nbf: 1799999900, exp: 1800000400, jti: j4}, request_brand: brand-a, expect: accept}  # pragma: allowlist secret
  - {id: ow_overlap_new_key,    side: ow,  key: test-ow-2, key_state: overlap, header: {alg: ES256, kid: test-ow-2}, claims: {iss: ow-issuer, aud: ow, sub: "a1b2c3d4e5f60718293a4b5c6d7e8f90", brand: brand-a, role: read_only, iat: 1799999900, nbf: 1799999900, exp: 1800000400, jti: j5}, request_brand: brand-a, expect: accept}  # pragma: allowlist secret
  # ---- refused: header and signature ----
  - {id: alg_none,              side: ow,  key: none,  header: {alg: none}, base: ow_valid_admin, expect: reject, expect_rule: tc.header}
  - {id: alg_hs256_key_confusion, side: ow, key: test-ow-1-public-as-secret, header: {alg: HS256, kid: test-ow-1}, base: ow_valid_admin, expect: reject, expect_rule: tc.header}
  - {id: header_embedded_key,   side: ow,  key: test-ow-1, header: {alg: ES256, kid: test-ow-1, jwk: embedded}, base: ow_valid_admin, expect: reject, expect_rule: tc.header}
  - {id: header_key_address,    side: ow,  key: test-ow-1, header: {alg: ES256, kid: test-ow-1, jku: "https://attacker.example/keys"}, base: ow_valid_admin, expect: reject, expect_rule: tc.header}
  - {id: unknown_kid,           side: ow,  key: test-attacker-1, header: {alg: ES256, kid: unknown}, base: ow_valid_admin, expect: reject, expect_rule: tc.header}
  - {id: wrong_signing_key,     side: ow,  key: test-attacker-1, header: {alg: ES256, kid: test-ow-1}, base: ow_valid_admin, expect: reject, expect_rule: tc.signature}
  - {id: overlap_ended_old_key, side: ow,  key: test-ow-1, key_state: after_overlap, header: {alg: ES256, kid: test-ow-1}, base: ow_valid_admin, expect: reject, expect_rule: tc.header}
  # ---- refused: issuer, audience, time ----
  - {id: wrong_issuer,          side: ow,  key: test-ow-1, base: ow_valid_admin, claims_set: {iss: other-issuer}, expect: reject, expect_rule: tc.time}
  - {id: wrong_audience,        side: ow,  key: test-ow-1, base: ow_valid_admin, claims_set: {aud: oa}, app: ow, expect: reject, expect_rule: tc.time}
  - {id: audience_array,        side: ow,  key: test-ow-1, base: ow_valid_admin, claims_set: {aud: [ow, oa]}, expect: reject, expect_rule: tc.time}
  - {id: expired,               side: ow,  key: test-ow-1, base: ow_valid_admin, claims_set: {exp: 1799999999}, expect: reject, expect_rule: tc.time}
  - {id: not_yet_valid,         side: ow,  key: test-ow-1, base: ow_valid_admin, claims_set: {nbf: 1800000100}, expect: reject, expect_rule: tc.time}
  - {id: lifetime_too_long,     side: ow,  key: test-ow-1, base: ow_valid_admin, claims_set: {iat: 1799999900, exp: 1800000501}, expect: reject, expect_rule: tc.time}
  - {id: missing_jti,           side: ow,  key: test-ow-1, base: ow_valid_admin, claims_remove: [jti], expect: reject, expect_rule: tc.contents}
  # ---- refused: the two sides never mix ----
  - {id: ose_token_on_ow,       side: ow,  key: test-ose-1, header: {alg: ES256, kid: test-ose-1}, base: ose_valid_junior, app: ow, expect: reject, expect_rule: tc.header}
  - {id: ow_token_on_ose,       side: ose, key: test-ow-1,  header: {alg: ES256, kid: test-ow-1}, base: ow_valid_admin, app: ose, expect: reject, expect_rule: tc.header}
  - {id: forged_matching_audience_on_ow, side: ow, key: test-ose-1, header: {alg: ES256, kid: test-ow-1}, base: ow_valid_admin, expect: reject, expect_rule: tc.signature}
  - {id: forged_matching_audience_on_ose, side: ose, key: test-ow-1, header: {alg: ES256, kid: test-ose-1}, base: ose_valid_junior, expect: reject, expect_rule: tc.signature}
  # ---- refused: contents ----
  - {id: extra_claim_email,     side: ow,  key: test-ow-1, base: ow_valid_admin, claims_add: {email: someone@example.com}, expect: reject, expect_rule: tc.contents}
  - {id: extra_claim_name,      side: ow,  key: test-ow-1, base: ow_valid_admin, claims_add: {name: Someone}, expect: reject, expect_rule: tc.contents}
  - {id: extra_claim_tier,      side: ow,  key: test-ow-1, base: ow_valid_admin, claims_add: {tier: paid}, expect: reject, expect_rule: tc.contents}
  - {id: extra_claim_count,     side: ose, key: test-ose-1, base: ose_valid_junior, claims_add: {events_attended: 7}, expect: reject, expect_rule: tc.contents}
  - {id: brand_list,            side: ow,  key: test-ow-1, base: ow_valid_admin, claims_set: {brand: [brand-a, brand-b]}, expect: reject, expect_rule: tc.contents}
  - {id: super_admin_role,      side: ow,  key: test-ow-1, base: ow_valid_admin, claims_set: {role: super_admin}, expect: reject, expect_rule: tc.contents}
  - {id: unknown_role,          side: ose, key: test-ose-1, base: ose_valid_junior, claims_set: {role: owner}, expect: reject, expect_rule: tc.contents}
  - {id: unknown_designation,   side: ow,  key: test-ow-1, base: ow_valid_no_brand, claims_set: {designations: [curator]}, expect: reject, expect_rule: tc.contents}
  - {id: designations_on_ose,   side: ose, key: test-ose-1, base: ose_valid_junior, claims_add: {designations: [dj]}, expect: reject, expect_rule: tc.contents}
  - {id: sub_is_email,          side: ow,  key: test-ow-1, base: ow_valid_admin, claims_set: {sub: someone@example.com}, expect: reject, expect_rule: tc.contents}
  # ---- refused: request context ----
  - {id: brand_mismatch,        side: ow,  key: test-ow-1, base: ow_valid_admin, request_brand: brand-b, expect: reject, expect_rule: tc.brand}
  - {id: revoked_by_valid_after, side: ow, key: test-ow-1, base: ow_valid_admin, valid_after: 1799999950, expect: reject, expect_rule: tc.valid_after}
  - {id: not_revoked_before_stamp, side: ow, key: test-ow-1, base: ow_valid_admin, valid_after: 1799999800, request_brand: brand-a, expect: accept}
  # ---- boundaries: time, valid-after, sizes (zero leeway) ----
  - {id: valid_after_equal,     side: ow,  key: test-ow-1, base: ow_valid_admin, valid_after: 1799999900, expect: reject, expect_rule: tc.valid_after}
  - {id: valid_after_one_second_before_iat, side: ow, key: test-ow-1, base: ow_valid_admin, valid_after: 1799999899, request_brand: brand-a, expect: accept}
  - {id: exp_equals_now,        side: ow,  key: test-ow-1, base: ow_valid_admin, claims_set: {exp: 1800000000}, expect: reject, expect_rule: tc.time}
  - {id: exp_one_second_left,   side: ow,  key: test-ow-1, base: ow_valid_admin, claims_set: {exp: 1800000001}, request_brand: brand-a, expect: accept}
  - {id: nbf_equals_now,        side: ow,  key: test-ow-1, base: ow_valid_admin, claims_set: {nbf: 1800000000}, request_brand: brand-a, expect: accept}
  - {id: nbf_one_second_ahead,  side: ow,  key: test-ow-1, base: ow_valid_admin, claims_set: {nbf: 1800000001}, expect: reject, expect_rule: tc.time}
  - {id: lifetime_exactly_600,  side: ow,  key: test-ow-1, base: ow_valid_admin, claims_set: {iat: 1799999900, exp: 1800000500}, request_brand: brand-a, expect: accept}
  - {id: iat_in_future,         side: ow,  key: test-ow-1, base: ow_valid_admin, claims_set: {iat: 1800000001, exp: 1800000400}, expect: reject, expect_rule: tc.time}
  - {id: oversized_token,       side: ow,  key: test-ow-1, base: ow_valid_admin, token_size_bytes: 4097, expect: reject, expect_rule: tc.header}
  # ---- refused: shapes ----
  - {id: alg_lowercase,         side: ow,  key: test-ow-1, header: {alg: es256, kid: test-ow-1}, base: ow_valid_admin, expect: reject, expect_rule: tc.header}
  - {id: header_crit,           side: ow,  key: test-ow-1, header: {alg: ES256, kid: test-ow-1, crit: [exp]}, base: ow_valid_admin, expect: reject, expect_rule: tc.header}
  - {id: signature_wrong_encoding, side: ow, key: test-ow-1, base: ow_valid_admin, signature_form: der, expect: reject, expect_rule: tc.signature}
  - {id: duplicate_claim_names, side: ow,  key: test-ow-1, base: ow_valid_admin, raw_duplicate_claim: role, expect: reject, expect_rule: tc.contents}
  - {id: sub_wrong_length,      side: ow,  key: test-ow-1, base: ow_valid_admin, claims_set: {sub: "a1b2c3d4e5f60718293a4b5c6d7e8f"}, expect: reject, expect_rule: tc.contents}  # pragma: allowlist secret
  - {id: sub_not_hex,           side: ow,  key: test-ow-1, base: ow_valid_admin, claims_set: {sub: "g1b2c3d4e5f60718293a4b5c6d7e8f90"}, expect: reject, expect_rule: tc.contents}
  - {id: role_without_brand,    side: ow,  key: test-ow-1, base: ow_valid_no_brand, claims_add: {role: admin}, expect: reject, expect_rule: tc.contents}
  - {id: brand_without_role,    side: ow,  key: test-ow-1, base: ow_valid_admin, claims_remove: [role], expect: reject, expect_rule: tc.contents}
# fixtures:end
```

How to read a case: `base` means "start from that case's header and claims, then apply `header` if the case gives one (it replaces the base header), then `claims_set` (replace), `claims_add` (add) or `claims_remove`". A case with a `key` other than the named side's current key is signed by that key, so the signature check is what refuses it. A case with `token_size_bytes` pads the header to that size; `signature_form: der` encodes the signature in DER instead of the raw form; `raw_duplicate_claim` writes that claim name twice in the payload. Every refused case names `expect_rule`, the rule id (section 2) that must refuse it, so a test can check the right rule fired. Cross-side cases whose key id is not in the receiving side's set (`ose_token_on_ow`, `ow_token_on_ose`) and an unknown or ended-overlap `kid` are `tc.header`; an array `aud` is `tc.time`; a signature in the wrong encoding is `tc.signature`. A case with `app` names which app on the side receives it. A case with no `request_brand` is checked without a brand comparison.

## 5. How a spoke uses it

- The identity service's tests mint every case and check that its own verifier gives the stated result. Each side's app tests do the same with its own side's keys.
- A new claim, role, designation or audience is added here first, in a human-reviewed OCR-docs PR, with its fixture. A spoke adds no claim of its own.
- Born red: before a verifier is trusted, each single-fault refusal case is watched failing against a verifier with that one check removed. The cross-side and forged cases fault more than one rule on purpose; they are defence in depth and are exempt from the one-check-removal test, but must still be refused by a complete verifier.
- Number in this document: 53 fixtures. Method: parse the fenced block as YAML and count `fixtures` (10 accepted, 43 refused).

## 6. Review record

- Jon, 8 Dec 2026, read at 94320f8: `ES256` pinned and a 128-bit random hex `sub` are confirmed (random source, never derived). The boundary, leeway, extra-fixture, throwaway-key and refusal-counting changes above come from his read.
