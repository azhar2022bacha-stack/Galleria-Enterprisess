# Admin Access

The root owner opens **Admin → Consign → Admin Access** (the item immediately below Consign), creates an account with an email and password, and selects its allowed sections. The account signs in at `/admin/login`. This creates a website account, not an email mailbox. Email delivery is not required.

There are 64 selectable section permissions, including individual Settings subpages. Administrator management remains root-only. Section access includes that section's existing actions and necessary shared records. For example, Product Queries can read a seller's products but cannot save product changes. Owners includes its existing verification and balance controls. Withdrawal permissions do not allow arbitrary balance adjustments.

## Existing accounts and deployment

- Database initialization adds `permissions`, `session_version`, and `display_name` to `admin_accounts`. Existing records and passwords are preserved.
- The root owner retains full access. Existing non-root accounts start with no assigned sections. The owner must assign their sections in Admin Access after deployment.
- Accounts created through the older Accounts screen also start with no sections.
- Permissions are checked against the current account on every privileged request. Unknown API capabilities default to owner-only. Keep `src/lib/adminPermissions.ts` updated when adding new admin endpoints.
- Password changes and suspension/reactivation increment the session version. Old sign-ins cannot be reused. Permission edits take effect on the next request. The open menu refreshes within 30 seconds or when its window receives focus.
- PostgreSQL is authoritative for administrator accounts, using `DATABASE_URL` or the existing default database connection. Account creation, password resets and login do not switch to JSON credentials during an outage. A database connection is required. The JSON file is only a best-effort backup and a source for the existing empty-database import.
- Creation and password resets read back and verify the saved credential before reporting success. Login reads the same primary record and confirms its active credential version before issuing a session. Database outages return a temporary-unavailability response instead of an invalid-password response.
- After creation or reset, the owner can copy the submitted password, the saved email and the login link. The password is retained only in that page's component memory until dismissal, switching accounts or leaving the page. It is not returned by the server, stored in browser storage or added to audit logs. The reset form locks while saving to prevent copying a value that changed after submission.
- Server audit records capture account creation, permission changes, password resets, status changes and deletion, without storing plaintext passwords.

## Verification

Run `node scripts/test-admin-access.cjs` with `ADMIN_ACCESS_TEST_DATABASE_URL` set to a **local** PostgreSQL URL. The test creates and removes its own isolated schema and disk backup directory. It covers existing-schema migration, sign-in, selected and forbidden sections, shared read/write separation, owner protection, privilege escalation, permission changes, session revocation, outages, deletion and audit records. Credential regressions cover a fresh server process, exact Unicode and whitespace password handling, email normalization, concurrent resets/permission edits, corrupt or unwritable backups, and outages with and without an explicit database URL.

Also run the existing `scripts/test-support-inbox.cjs` with its documented local test database variable, and `npm run build`.
