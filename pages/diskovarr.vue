<script setup>
import SelectComponent from '~/components/SelectComponent.vue'
import useService from '~/services/useService.js'
import { useUiStore } from '~/stores/ui.js'
import { formatTimestamp } from '~/helper/formatTimestamp.js'

const { diskovarrService, configService, processService } = useService()
const toast = useToast()
const uiStore = useUiStore()

const DISKOVARR_DOCS_URL = 'https://github.com/Lebbitheplow/diskovarr#readme'

const supported = ref(null)
const loading = ref(true)
const saving = ref(false)
const testing = ref(false)
const syncing = ref(false)
const statusLoading = ref(false)
const error = ref('')
const status = ref(null)
const statusError = ref('')
const testResult = ref(null)
const apiKeyVisible = ref(false)
const adminPasswordVisible = ref(false)
const bridgeKeyConfigured = ref(false)
let statusTimer = null

const draft = reactive({
  enabled: false,
  url: 'http://127.0.0.1:3232',
  api_key: '',
  admin_password: '',
  request_mode: 'pull',
  riven_url: '',
  configure_riven: true,
  configure_connections: true,
})

const requestModeOptions = [
  { value: 'pull', label: 'Pull - Riven polls Diskovarr for approved requests' },
  { value: 'push', label: 'Push - Diskovarr sends approvals to Riven immediately' },
]

const errorMessage = (err, fallback) => String(
  err?.data?.detail || err?.response?.data?.detail || err?.message || fallback
)

const formatWhen = (value) => {
  if (!value) return 'Never'
  const ts = Date.parse(value)
  if (Number.isNaN(ts)) return value
  return formatTimestamp(ts, uiStore.logTimestampFormat)
}

const lastSync = computed(() => status.value?.last_sync || null)
const lastSyncSteps = computed(() => {
  const steps = lastSync.value?.steps
  if (!steps || typeof steps !== 'object') return []
  return Object.entries(steps).map(([name, value]) => ({
    name,
    value: Array.isArray(value) ? (value.length ? value.join(', ') : 'nothing to update') : String(value),
  }))
})
const bridge = computed(() => status.value?.riven_bridge || {})
const bridgeAligned = computed(() => (
  bridge.value.configured && bridge.value.riven_enabled
  && bridge.value.riven_url_matches && bridge.value.riven_key_matches
))
const requestCounts = computed(() => status.value?.requests || null)
const connections = computed(() => status.value?.connections || null)
const validationWarnings = computed(() => {
  if (!draft.enabled) return []
  const warnings = []
  if (!String(draft.url || '').trim()) warnings.push('Diskovarr URL is required.')
  if (!String(draft.api_key || '').trim() && !String(draft.admin_password || '').trim()) {
    warnings.push('Provide the Diskovarr API key (Admin → General) or the admin password.')
  }
  return warnings
})

const stateBadgeClass = (ok, warn = false) => (
  ok
    ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
    : warn
      ? 'border-amber-500/40 bg-amber-950/30 text-amber-100'
      : 'border-red-500/40 bg-red-950/40 text-red-200'
)

const loadConfig = async () => {
  const config = await configService.getConfig()
  const block = config?.diskovarr || {}
  draft.enabled = !!block.enabled
  draft.url = block.url || 'http://127.0.0.1:3232'
  draft.api_key = block.api_key || ''
  draft.admin_password = block.admin_password || ''
  draft.request_mode = block.request_mode === 'push' ? 'push' : 'pull'
  draft.riven_url = block.riven_url || ''
  draft.configure_riven = block.configure_riven !== false
  draft.configure_connections = block.configure_connections !== false
  bridgeKeyConfigured.value = !!block.riven_bridge_key
}

const loadStatus = async () => {
  statusLoading.value = true
  statusError.value = ''
  try {
    status.value = await diskovarrService.getStatus()
  } catch (err) {
    statusError.value = errorMessage(err, 'Failed to load Diskovarr status.')
  } finally {
    statusLoading.value = false
  }
}

const startPolling = () => {
  if (statusTimer) return
  statusTimer = setInterval(loadStatus, 30000)
}
const stopPolling = () => {
  if (!statusTimer) return
  clearInterval(statusTimer)
  statusTimer = null
}

const payload = () => ({
  diskovarr: {
    enabled: draft.enabled === true,
    url: String(draft.url || '').trim(),
    api_key: String(draft.api_key || '').trim(),
    admin_password: String(draft.admin_password || ''),
    request_mode: draft.request_mode === 'push' ? 'push' : 'pull',
    riven_url: String(draft.riven_url || '').trim(),
    configure_riven: draft.configure_riven === true,
    configure_connections: draft.configure_connections === true,
  },
})

const save = async (persist = true) => {
  saving.value = true
  error.value = ''
  try {
    await configService.updateConfig(null, payload(), persist)
    await loadConfig()
    toast.success({
      title: 'Diskovarr settings saved',
      message: persist ? 'Saved to file. Wiring runs in the background.' : 'Applied in memory. Wiring runs in the background.',
    })
    setTimeout(loadStatus, 4000)
  } catch (err) {
    error.value = errorMessage(err, 'Failed to save Diskovarr settings.')
  } finally {
    saving.value = false
  }
}

const test = async () => {
  testing.value = true
  testResult.value = null
  error.value = ''
  try {
    testResult.value = await diskovarrService.testConnection({
      url: String(draft.url || '').trim(),
      api_key: String(draft.api_key || '').trim(),
      admin_password: String(draft.admin_password || ''),
    })
    if (testResult.value?.admin_access) {
      toast.success({ title: 'Diskovarr reachable', message: `Version ${testResult.value.version || 'unknown'} with admin access.` })
    } else {
      toast.warning({ title: 'Diskovarr reachable', message: 'Reachable, but the credentials do not grant admin access.' })
    }
  } catch (err) {
    error.value = errorMessage(err, 'Diskovarr connection test failed.')
  } finally {
    testing.value = false
  }
}

const runSync = async () => {
  syncing.value = true
  error.value = ''
  try {
    const result = await diskovarrService.runSync()
    if (result?.ok) {
      toast.success({ title: 'Diskovarr wired', message: 'Riven bridge and connections are up to date.' })
    } else {
      error.value = (result?.errors || []).join(' ') || 'Diskovarr sync did not complete.'
    }
    await loadConfig()
    await loadStatus()
  } catch (err) {
    error.value = errorMessage(err, 'Diskovarr sync failed.')
  } finally {
    syncing.value = false
  }
}

onMounted(async () => {
  uiStore.loadLogTimestampFormat()
  try {
    const caps = await processService.getCapabilities()
    supported.value = caps?.diskovarr === true
    if (!supported.value) return
    await Promise.all([loadConfig(), loadStatus()])
    startPolling()
  } catch (err) {
    supported.value = false
    error.value = errorMessage(err, 'Failed to load Diskovarr settings.')
  } finally {
    loading.value = false
  }
})

onBeforeUnmount(stopPolling)
</script>

<template>
  <div class="min-h-full space-y-4 bg-gray-900 px-4 py-4 text-white md:px-8">
    <InfoBar />

    <header class="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
      <div>
        <h1 class="text-3xl font-bold">Diskovarr</h1>
        <p class="mt-1 text-xs text-slate-400">
          Requests and recommendations for your media server. DUMB provisions the Riven request bridge and shares its service connections with Diskovarr automatically.
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        <a
          :href="DISKOVARR_DOCS_URL"
          target="_blank"
          rel="noopener"
          class="button-small border border-slate-50/20 !px-3 !py-2"
          title="Open the Diskovarr project page."
        >
          <span class="material-symbols-rounded !text-[18px]">open_in_new</span><span>Docs</span>
        </a>
        <button
          class="button-small border border-slate-50/20 !px-3 !py-2"
          :disabled="statusLoading || supported === false"
          title="Refresh the live integration status."
          @click="loadStatus"
        >
          <span class="material-symbols-rounded !text-[18px]" :class="{ 'animate-spin': statusLoading }">{{ statusLoading ? 'progress_activity' : 'refresh' }}</span><span>Refresh</span>
        </button>
        <button
          class="button-small border border-slate-50/20 !px-3 !py-2"
          :disabled="syncing || !draft.enabled || supported === false"
          title="Provision the Riven bridge key and push DUMB connections into Diskovarr now."
          @click="runSync"
        >
          <span class="material-symbols-rounded !text-[18px]" :class="{ 'animate-spin': syncing }">{{ syncing ? 'progress_activity' : 'sync' }}</span><span>Sync now</span>
        </button>
      </div>
    </header>

    <div v-if="loading" class="flex items-center gap-2 text-gray-400">
      <span class="animate-spin material-symbols-rounded">progress_activity</span>
      <span>Loading Diskovarr settings...</span>
    </div>

    <template v-else>
      <div v-if="supported === false" class="border border-amber-500/30 bg-amber-950/30 p-3 text-sm text-amber-100">
        This backend does not expose the Diskovarr integration.
      </div>
      <div v-if="error" class="border border-red-500/30 bg-red-950/30 p-3 text-sm text-red-200">{{ error }}</div>

      <section v-if="supported" class="border border-slate-700/70 bg-slate-900/30">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-700/60 px-3 py-3">
          <div class="text-sm font-semibold text-slate-100">Integration status</div>
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <span class="rounded-full border px-2 py-0.5" :class="stateBadgeClass(status?.enabled, true)">
              {{ status?.enabled ? 'Enabled' : 'Disabled' }}
            </span>
            <span v-if="status?.enabled" class="rounded-full border px-2 py-0.5" :class="stateBadgeClass(status?.reachable)">
              {{ status?.reachable ? `Reachable · v${status.version || '?'}` : 'Unreachable' }}
            </span>
            <span v-if="status?.reachable" class="rounded-full border px-2 py-0.5" :class="stateBadgeClass(status?.admin_access)">
              {{ status?.admin_access ? 'Admin access' : 'No admin access' }}
            </span>
          </div>
        </div>
        <div v-if="statusError" class="px-3 py-2 text-xs text-red-300">{{ statusError }}</div>
        <div v-if="status?.config_errors?.length" class="px-3 py-2 text-xs text-amber-200">
          <div v-for="(item, idx) in status.config_errors" :key="idx">{{ item }}</div>
        </div>
        <div v-if="status?.error" class="px-3 py-2 text-xs text-red-300">{{ status.error }}</div>
        <div v-if="status?.admin_error" class="px-3 py-2 text-xs text-amber-200">
          Admin API: {{ status.admin_error }}. Generate an API key in Diskovarr under Admin → General, or set the admin password below.
        </div>

        <div class="grid gap-3 px-3 py-3 md:grid-cols-2 xl:grid-cols-4 text-xs">
          <div class="rounded border border-slate-700/60 bg-slate-950/30 p-3 space-y-1">
            <div class="flex items-center justify-between">
              <span class="font-semibold text-slate-200">Riven request bridge</span>
              <span class="rounded-full border px-2 py-0.5" :class="stateBadgeClass(bridgeAligned, bridge.configured)">
                {{ bridgeAligned ? 'Wired' : bridge.configured ? 'Key cached' : 'Not configured' }}
              </span>
            </div>
            <div class="text-slate-400">Mode: <span class="text-slate-200">{{ bridge.mode || 'pull' }}</span></div>
            <div class="text-slate-400">Riven source enabled: <span class="text-slate-200">{{ bridge.riven_enabled ? 'yes' : 'no' }}</span></div>
            <div class="text-slate-400">Riven URL matches: <span class="text-slate-200">{{ bridge.riven_url_matches ? 'yes' : 'no' }}</span></div>
            <div class="text-slate-400">Riven key matches: <span class="text-slate-200">{{ bridge.riven_key_matches ? 'yes' : 'no' }}</span></div>
            <div v-if="bridge.error" class="text-amber-200">{{ bridge.error }}</div>
          </div>

          <div class="rounded border border-slate-700/60 bg-slate-950/30 p-3 space-y-1">
            <div class="font-semibold text-slate-200">Requests</div>
            <template v-if="requestCounts">
              <div class="text-slate-400">Pending: <span class="text-slate-200">{{ requestCounts.pending ?? 0 }}</span></div>
              <div class="text-slate-400">Approved: <span class="text-slate-200">{{ requestCounts.approved ?? 0 }}</span></div>
              <div class="text-slate-400">Declined: <span class="text-slate-200">{{ requestCounts.declined ?? 0 }}</span></div>
              <div class="text-slate-400">Movies / TV: <span class="text-slate-200">{{ requestCounts.movie ?? 0 }} / {{ requestCounts.tv ?? 0 }}</span></div>
            </template>
            <div v-else class="text-slate-500">Available once the Riven bridge key is provisioned.</div>
          </div>

          <div class="rounded border border-slate-700/60 bg-slate-950/30 p-3 space-y-1">
            <div class="font-semibold text-slate-200">Diskovarr connections</div>
            <template v-if="connections">
              <div class="text-slate-400">Riven: <span class="text-slate-200">{{ connections.riven_enabled ? (connections.riven_url || 'enabled') : 'disabled' }}</span></div>
              <div class="text-slate-400">Request mode: <span class="text-slate-200">{{ connections.dumb_request_mode || 'pull' }}</span></div>
              <div class="text-slate-400">Default service: <span class="text-slate-200">{{ connections.default_request_service || '—' }}</span></div>
              <div class="text-slate-400">Plex: <span class="text-slate-200">{{ connections.plex_url || '—' }}</span></div>
              <div class="text-slate-400">Tautulli: <span class="text-slate-200">{{ connections.tautulli_url || '—' }}</span></div>
              <div class="text-slate-400">Jellyfin: <span class="text-slate-200">{{ connections.jellyfin_enabled ? (connections.jellyfin_url || 'enabled') : '—' }}</span></div>
              <div class="text-slate-400">Radarr / Sonarr: <span class="text-slate-200">{{ connections.radarr_enabled ? 'on' : 'off' }} / {{ connections.sonarr_enabled ? 'on' : 'off' }}</span></div>
            </template>
            <div v-else class="text-slate-500">Needs admin access to Diskovarr.</div>
          </div>

          <div class="rounded border border-slate-700/60 bg-slate-950/30 p-3 space-y-1">
            <div class="flex items-center justify-between">
              <span class="font-semibold text-slate-200">Last wiring pass</span>
              <span v-if="lastSync && Object.keys(lastSync).length" class="rounded-full border px-2 py-0.5" :class="stateBadgeClass(lastSync.ok, !!lastSync.skipped)">
                {{ lastSync.ok ? 'OK' : lastSync.skipped ? 'Skipped' : 'Failed' }}
              </span>
            </div>
            <template v-if="lastSync && Object.keys(lastSync).length">
              <div class="text-slate-400">Trigger: <span class="text-slate-200">{{ lastSync.reason || '—' }}</span></div>
              <div class="text-slate-400">Finished: <span class="text-slate-200">{{ formatWhen(lastSync.finished_at || lastSync.started_at) }}</span></div>
              <div v-for="step in lastSyncSteps" :key="step.name" class="text-slate-400">
                {{ step.name }}: <span class="text-slate-200">{{ step.value }}</span>
              </div>
              <div v-for="(item, idx) in (lastSync.errors || [])" :key="idx" class="text-red-300">{{ item }}</div>
            </template>
            <div v-else class="text-slate-500">No wiring pass has run yet.</div>
          </div>
        </div>
      </section>

      <section v-if="supported" class="border border-slate-700/70 bg-slate-900/30">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-700/60 px-3 py-3">
          <div class="text-sm font-semibold text-slate-100">Connection settings</div>
          <div class="flex flex-wrap items-center gap-2">
            <button
              class="button-small border border-emerald-400/30 hover:apply !py-1.5 !px-3 !gap-1"
              :disabled="testing || !String(draft.url || '').trim()"
              title="Check that Diskovarr is reachable and the credentials grant admin access."
              @click="test"
            >
              <span class="material-symbols-rounded !text-[18px]" :class="{ 'animate-spin': testing }">{{ testing ? 'progress_activity' : 'wifi_tethering' }}</span>
              <span>{{ testing ? 'Testing...' : 'Test connection' }}</span>
            </button>
            <button
              class="button-small border border-slate-50/20 hover:apply !py-1.5 !px-3 !gap-1"
              :disabled="saving"
              @click="save(false)"
            >
              <span class="material-symbols-rounded !text-[18px]">memory</span>
              <span>Apply in memory</span>
            </button>
            <button
              class="button-small border border-slate-50/20 hover:start !py-1.5 !px-3 !gap-1"
              :disabled="saving"
              @click="save(true)"
            >
              <span class="material-symbols-rounded !text-[18px]" :class="{ 'animate-spin': saving }">{{ saving ? 'progress_activity' : 'save' }}</span>
              <span>Save to file</span>
            </button>
          </div>
        </div>

        <div class="space-y-4 p-3 text-xs text-slate-300">
          <div v-if="validationWarnings.length" class="rounded border border-amber-600/40 bg-amber-900/20 p-2 text-amber-200">
            <ul class="list-disc list-inside space-y-0.5">
              <li v-for="(warning, idx) in validationWarnings" :key="idx">{{ warning }}</li>
            </ul>
          </div>
          <div v-if="testResult" class="rounded border p-2" :class="stateBadgeClass(testResult.admin_access, testResult.ok)">
            Reachable (version {{ testResult.version || 'unknown' }}).
            {{ testResult.admin_access ? 'Admin access confirmed.' : `Admin access denied: ${testResult.admin_error || 'check the API key or admin password'}.` }}
          </div>

          <div class="grid gap-3 md:grid-cols-2">
            <label class="flex items-center gap-2">
              <input v-model="draft.enabled" type="checkbox" class="accent-sky-400" />
              <span>Enable the Diskovarr integration</span>
            </label>
            <label class="block space-y-1">
              <span class="block text-slate-400">Request mode</span>
              <SelectComponent v-model="draft.request_mode" :items="requestModeOptions" class="w-full" />
            </label>
          </div>

          <div class="grid gap-3 md:grid-cols-2">
            <label class="block space-y-1">
              <span class="block text-slate-400">Diskovarr URL</span>
              <Input v-model="draft.url" class="w-full" placeholder="http://127.0.0.1:3232" />
            </label>
            <label class="block space-y-1">
              <span class="block text-slate-400">Riven URL as seen from Diskovarr <span class="text-slate-500">(optional)</span></span>
              <Input v-model="draft.riven_url" class="w-full" placeholder="Blank = http://127.0.0.1:<riven port>" />
            </label>
            <label class="block space-y-1">
              <span class="block text-slate-400">Diskovarr API key <span class="text-slate-500">(Admin → General)</span></span>
              <div class="relative">
                <Input v-model="draft.api_key" :type="apiKeyVisible ? 'text' : 'password'" class="w-full pr-10" placeholder="Preferred credential" />
                <button type="button" class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400" :title="apiKeyVisible ? 'Hide API key' : 'Show API key'" @click="apiKeyVisible = !apiKeyVisible">
                  <span class="material-symbols-rounded !text-[18px]">{{ apiKeyVisible ? 'visibility_off' : 'visibility' }}</span>
                </button>
              </div>
            </label>
            <label class="block space-y-1">
              <span class="block text-slate-400">Admin password <span class="text-slate-500">(fallback for Diskovarr releases without API-key admin access)</span></span>
              <div class="relative">
                <Input v-model="draft.admin_password" :type="adminPasswordVisible ? 'text' : 'password'" class="w-full pr-10" placeholder="Optional" />
                <button type="button" class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400" :title="adminPasswordVisible ? 'Hide password' : 'Show password'" @click="adminPasswordVisible = !adminPasswordVisible">
                  <span class="material-symbols-rounded !text-[18px]">{{ adminPasswordVisible ? 'visibility_off' : 'visibility' }}</span>
                </button>
              </div>
            </label>
          </div>

          <div class="grid gap-2 md:grid-cols-2">
            <label class="flex min-h-[34px] items-center gap-2 border border-slate-700/50 bg-slate-950/30 px-2">
              <input v-model="draft.configure_riven" type="checkbox" class="accent-sky-400" />
              <span>Point Riven's request source at Diskovarr (provisions the 68-character bridge key)</span>
            </label>
            <label class="flex min-h-[34px] items-center gap-2 border border-slate-700/50 bg-slate-950/30 px-2">
              <input v-model="draft.configure_connections" type="checkbox" class="accent-sky-400" />
              <span>Share Riven, Plex, Tautulli, Radarr, Sonarr and Jellyfin connections with Diskovarr</span>
            </label>
          </div>

          <div class="text-slate-500">
            Riven is always kept current because DUMB manages it. Other services are only filled in when Diskovarr has nothing configured, so values you set in Diskovarr are never overwritten.
            <span v-if="bridgeKeyConfigured">A Riven bridge key is cached in the DUMB config.</span>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>
