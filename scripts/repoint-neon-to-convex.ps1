# One-off mechanical repoint: lib/neon -> lib/convex in screens/components.
# Run from repo root. Excluded: _layout.tsx, auth.tsx, reset-password.tsx, admin/login.tsx, src/lib/**.

$ErrorActionPreference = 'Stop'

$targets = @(
  'src/app/(tabs)/chat/[id].tsx',
  'src/app/(tabs)/comments/[postId].tsx',
  'src/app/(tabs)/post/[postId].tsx',
  'src/app/(tabs)/support/articles/[slug].tsx',
  'src/app/(tabs)/support/tickets/[id].tsx',
  'src/app/(tabs)/support/chat.tsx',
  'src/app/(tabs)/support/new.tsx',
  'src/app/(tabs)/user/[username].tsx',
  'src/app/(tabs)/create.tsx',
  'src/app/(tabs)/creator-studio.tsx',
  'src/app/(tabs)/discover.tsx',
  'src/app/(tabs)/edit-profile.tsx',
  'src/app/(tabs)/follow-requests.tsx',
  'src/app/(tabs)/home.tsx',
  'src/app/(tabs)/inbox.tsx',
  'src/app/(tabs)/notifications.tsx',
  'src/app/(tabs)/profile.tsx',
  'src/app/(tabs)/reelyx.tsx',
  'src/app/(tabs)/settings.tsx',
  'src/app/(tabs)/support.tsx',
  'src/app/admin/community.tsx',
  'src/app/admin/index.tsx',
  'src/app/admin/media.tsx',
  'src/app/admin/profile.tsx',
  'src/app/admin/roles.tsx',
  'src/app/admin/security.tsx',
  'src/app/admin/settings.tsx',
  'src/app/guardian-consent.tsx',
  'src/app/guardian-pending.tsx',
  'src/app/index.tsx',
  'src/components/admin/AdminGate.tsx',
  'src/components/admin/AdminProvider.tsx',
  'src/components/ChatWindow.tsx',
  'src/components/FollowListScreen.tsx',
  'src/components/PostCard.tsx',
  'src/components/ProfileMenu.tsx',
  'src/components/ReelyxCommentsSheet.tsx'
)

# Special stale-migration strings, replaced before the generic word swaps.
$specialStrings = [ordered]@{
  'Apply neon/features_v3.sql after neon/admin_rbac_v2.sql.' = 'Apply the latest Convex deployment.'
  'Apply neon/oversight_v10.sql, redeploy the Worker, then try again.' = 'Apply the latest Convex deployment, then try again.'
  'Mirrors private.admin_permissions_for_role() in neon/admin_rbac_v2.sql. Every admin RPC rechecks these permissions in Postgres.' = 'Mirrors the admin permission roles in Convex. Every admin function rechecks these permissions server-side.'
}

$results = @()

foreach ($rel in $targets) {
  $path = Join-Path (Get-Location) $rel
  if (-not (Test-Path -LiteralPath $path)) { Write-Host "MISSING $rel"; continue }
  $raw = Get-Content -LiteralPath $path -Raw
  $count = ([regex]::Matches($raw, '\bneon\b|\bNeon\b|\bNeonClient\b|lib/neon')).Count

  $c = $raw

  # 1. Import statements: path and named bindings.
  $c = $c -replace "import \{ neon \} from '((?:\.\./)+)lib/neon';", "import { backend } from '`$1lib/convex';"
  $c = $c -replace "import \{ neon, type NeonClient \} from '((?:\.\./)+)lib/neon';", "import { backend, type BackendClient } from '`$1lib/convex';"
  $c = $c -replace "import type \{ NeonClient \} from '((?:\.\./)+)lib/neon';", "import type { BackendClient } from '`$1lib/convex';"
  $c = $c -replace "import \{ isNeonConfigured, neon \} from '((?:\.\./)+)lib/neon';", "import { isConvexConfigured, backend } from '`$1lib/convex';"

  # 2. Stale migration strings first (they contain lowercase 'neon/').
  foreach ($k in $specialStrings.Keys) { $c = $c.Replace($k, $specialStrings[$k]) }

  # 3. Identifiers.
  $c = $c -replace '\bNeonClient\b', 'BackendClient'
  $c = $c -replace '\bneon\b', 'backend'

  # 4. Env var reference.
  $c = $c -replace 'EXPO_PUBLIC_NEON_URL', 'EXPO_PUBLIC_CONVEX_URL'

  # 5. Remaining brand mentions in user-visible strings.
  $c = $c -replace '\bNeon\b', 'Convex'
  $c = $c -replace '\bneon\b', 'Convex'

  if ($c -ne $raw) {
    [System.IO.File]::WriteAllText($path, $c)
    $results += [pscustomobject]@{ File = $rel; Refs = $count }
  } else {
    Write-Host "NOCHANGE $rel"
  }
}

$results | Format-Table -AutoSize
