/**
 * J&T Express - Transportation Monitoring System
 * Firebase Firestore Service Layer (v4 — SSOT, 3-Tier Architecture, 4H Audit Logs, Shift Management & Reporting Engine)
 */

// Cross-Tab Broadcast Channel for Real-Time Multi-Tab Synchronization (Firebase-Only Mode)
const JNT_SYNC_BUS_NAME = 'jnt_global_event_bus_v1';
let jntSyncChannel = null;
try {
    if (typeof BroadcastChannel !== 'undefined') {
        jntSyncChannel = new BroadcastChannel(JNT_SYNC_BUS_NAME);
        jntSyncChannel.onmessage = (event) => {
            if (event.data && event.data.type === 'JNT_DATA_MUTATION') {
                console.log('[GLOBAL SYNC BUS] Received Cross-Tab Event:', event.data.detail);
                window.dispatchEvent(new CustomEvent('jnt_data_updated', { detail: event.data.detail }));
            }
        };
    }
} catch (e) {
    console.warn('[GLOBAL SYNC BUS] BroadcastChannel unsupported:', e.message);
}

// ⚡ FIREBASE-ONLY MODE: Semua data langsung ke Firestore, tidak ada penyimpanan di device.
// Jika tidak ada koneksi internet, operasi akan ditolak.

// Network status monitor - menampilkan notifikasi jika koneksi terputus
if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
        console.log('[NETWORK] Koneksi internet pulih. Firestore tersedia.');
        window.dispatchEvent(new CustomEvent('jnt_network_online'));
    });
    window.addEventListener('offline', () => {
        console.warn('[NETWORK] Koneksi internet terputus. Input data ditolak.');
        window.dispatchEvent(new CustomEvent('jnt_network_offline'));
    });
}

const JNTFirebaseService = {

    // Broadcast data mutation across local listeners and open browser tabs
    notifyDataMutated(detail) {
        // 1. Trigger local browser window event
        window.dispatchEvent(new CustomEvent('jnt_data_updated', { detail }));

        // 2. Broadcast cross-tab jika multi-tab terbuka
        if (jntSyncChannel) {
            try {
                jntSyncChannel.postMessage({ type: 'JNT_DATA_MUTATION', detail, timestamp: Date.now() });
            } catch (e) { }
        }

        // 3. Paksa refresh data subscriber seketika di memori lokal tanpa menunggu network roundtrip
        if (detail && detail.colName && this.forceRefreshSub) {
            try {
                this.forceRefreshSub(detail.colName);
            } catch (e) { }
        }
    },

    // ⚡ DUAL CACHE LAYER: Memory Cache + LocalStorage Persistence Fallback
    // Memastikan saat halaman direfresh atau berpindah menu, data tidak blank (0ms render),
    // lalu otomatis tersinkronisasi dengan Firestore secara real-time.
    _stripPhotosForLocalStorage(value, keyName = '') {
        if (typeof value === 'string') {
            const trimmed = value.trim();
            if (trimmed.startsWith('data:image/') || keyName === 'fotoSampai' || keyName === 'fotoBukti') {
                return '';
            }
            return value;
        }
        if (Array.isArray(value)) {
            return value.map(item => this._stripPhotosForLocalStorage(item));
        }
        if (value && typeof value === 'object' && !(value instanceof Date)) {
            const clone = {};
            for (const [k, v] of Object.entries(value)) {
                if (k === 'fotoSampai' || k === 'fotoBukti') {
                    if (typeof v === 'string' && v.trim()) {
                        clone.hasFotoSampai = true;
                    }
                    clone[k] = '';
                } else if (typeof v === 'string' && v.trim().startsWith('data:image/')) {
                    clone[k] = '';
                    if (k === 'foto') clone.hasFoto = true;
                } else {
                    clone[k] = this._stripPhotosForLocalStorage(v, k);
                }
            }
            return clone;
        }
        return value;
    },

    _purgeLegacyPhotosFromLocalStorage() {
        if (this._didPurgeLocalPhotos || typeof localStorage === 'undefined') return;
        this._didPurgeLocalPhotos = true;
        try {
            const keys = [];
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && (k.startsWith('jnt_cache_') || k.startsWith('jnt_store_'))) keys.push(k);
            }
            for (const k of keys) {
                const raw = localStorage.getItem(k);
                if (!raw) continue;
                if (raw.includes('data:image/') || raw.includes('"fotoSampai"')) {
                    try {
                        const parsed = JSON.parse(raw);
                        const cleaned = this._stripPhotosForLocalStorage(parsed);
                        localStorage.setItem(k, JSON.stringify(cleaned));
                    } catch (_) {
                        if (raw.includes('data:image/')) localStorage.removeItem(k);
                    }
                }
            }
        } catch (_) { }
    },

    _buildReturnMonitoringDoc({ ret, origin = {}, retKey, asalKey = '', vendor, tripName, jamBerangkat, jamSampai, isFinished }) {
        return {
            id: retKey,
            kodeTugas: retKey,
            kodeTugasBalikan: retKey,
            kodeTugasAsal: asalKey,
            tripType: 'RETURN',
            isBalikan: true,
            vendor: vendor,
            platNomor: ret.platNomor || origin.platNomor || '-',
            driver1: ret.driver1 || origin.driver1 || '-',
            driver2: ret.driver2 || origin.driver2 || '',
            driverPhone: ret.driverPhone || origin.driverPhone || '',
            driver2Phone: ret.driver2Phone || origin.driver2Phone || '',
            totalAwb: ret.totalAwb || '',
            trip: tripName,
            namaRute: tripName,
            tlc: ret.tlc || origin.tlc || 'JKT999 FUSO',
            jenisMobil: ret.jenisMobil || origin.jenisMobil || 'FUSO',
            jamBerangkat: jamBerangkat,
            jamBerangkatGateway: jamBerangkat,
            jamSampaiAktual: jamSampai,
            jamSampaiJKT999: jamSampai,
            targetSLAHours: ret.targetSLABalikanHours || ret.targetSLAHours || origin.targetSLAReturnHours || 16,
            targetSLABalikanHours: ret.targetSLABalikanHours || 16,
            statusPerjalanan: isFinished ? 'COMPLETED' : (ret.statusPerjalanan || 'ON PROGRESS'),
            alasan: ret.alasan || '',
            lokasiSampai: ret.lokasiSampai || '',
            catatanSampai: ret.catatanSampai || ret.catatan || '',
            catatan: ret.catatan || ret.catatanSampai || '',
            fotoSampai: ret.fotoSampai || '',
            hasFotoSampai: Boolean(ret.hasFotoSampai || ret.fotoSampai),
            durasiBalikanMinutes: ret.durasiBalikanMinutes ?? null,
            totalTelatMinutes: ret.totalTelatMinutes ?? null,
            inputBy: ret.inputBy || '',
            slots: {}
        };
    },

    getLocalStore(colName) {
        this._purgeLegacyPhotosFromLocalStorage();
        this._cachedSubData = this._cachedSubData || {};
        let baseList = [];
        if (this._cachedSubData[colName] && this._cachedSubData[colName].length > 0) {
            baseList = this._cachedSubData[colName];
        } else {
            try {
                // ✅ ISOLASI PER-TAB: Gunakan sessionStorage agar cache koleksi Tab 1 (mis. Admin) tidak tercampur dengan Tab 2 (mis. Vendor)
                if (typeof sessionStorage !== 'undefined') {
                    const raw = sessionStorage.getItem('jnt_cache_' + colName);
                    if (raw) {
                        const parsed = JSON.parse(raw);
                        if (Array.isArray(parsed)) {
                            this._cachedSubData[colName] = parsed;
                            baseList = parsed;
                        }
                    }
                }
            } catch (_) { }
        }
        // STRICT FIRESTORE SSOT: Jangan menggabungkan kembali cache arsip lama (_mergeWithHostingArchive) ke dalam getLocalStore
        // agar dokumen yang sudah dihapus dari Cloud Firestore tidak pernah hidup kembali dari cache arsip.
        const isTripCol = ['incoming', 'sla_outbound', 'monitoring_4h', 'sla_return', 'sla_roundtrip'].includes(colName);
        if (isTripCol && Array.isArray(baseList) && baseList.length > 0) {
            const deletedSet = this._getDeletedTripIdsSet();
            if (deletedSet && deletedSet.size > 0) {
                baseList = baseList.filter(doc => {
                    if (!doc) return false;
                    const k = String(doc.kodeTugas || doc.kodeTugasBalikan || doc.id || doc._docId || '').trim();
                    const asal = String(doc.kodeTugasAsal || '').trim();
                    return !deletedSet.has(k) && (!asal || !deletedSet.has(asal));
                });
            }
        }
        return this.filterListByActiveVendorScope(colName, baseList);
    },

    // ----------------------------------------------------
    // 🏢 VENDOR DATA ISOLATION & ANTI-PRIVILEGE-ESCALATION ENGINE
    // Memastikan role dan identitas vendor selalu mengacu pada profil
    // terverifikasi dari Firebase Auth / Firestore (_verifiedAuthProfile)
    // dan tidak dapat dimanipulasi melalui DevTools Console (sessionStorage/localStorage).
    // ----------------------------------------------------
    _verifiedAuthProfile: null,

    setVerifiedAuthProfile(profile) {
        if (!profile || typeof profile !== 'object') {
            this._verifiedAuthProfile = null;
            return;
        }
        const normRole = this.normalizeRole ? this.normalizeRole(profile.role) : String(profile.role || 'STAFF_VEHICLE_DISPATCH').toUpperCase();
        const rawVendor = profile.vendorName || profile.vendorShort || profile.vendor || '';
        const normVendorName = (normRole === 'VENDOR' && rawVendor)
            ? (this.normalizeVendorName ? this.normalizeVendorName(rawVendor) : rawVendor)
            : '';
        const normVendorShort = (normRole === 'VENDOR' && normVendorName)
            ? (this.formatVendorShort ? this.formatVendorShort(normVendorName) : rawVendor.toUpperCase())
            : '';

        this._verifiedAuthProfile = Object.freeze({
            uid: String(profile.uid || profile.id || '').trim(),
            username: String(profile.username || '').toLowerCase().trim(),
            fullname: String(profile.fullname || profile.username || '').trim(),
            role: normRole,
            vendorName: normVendorName,
            vendorShort: normVendorShort,
            status: String(profile.status || 'Aktif').trim()
        });

        // Pulihkan sessionStorage jika sempat diubah dari console
        this.enforceVerifiedSessionIntegrity();

        // Jika role yang terverifikasi adalah VENDOR, muat ulang listener onSnapshot
        // agar menggunakan query terfilter .where('vendor', '==', ...) yang selaras dengan Firestore Security Rules
        if (normRole === 'VENDOR' && typeof this.refreshVendorScopedListeners === 'function') {
            this.refreshVendorScopedListeners();
        }
        if (typeof window !== 'undefined') {
            try {
                if (typeof window.renderVendorTabs === 'function') window.renderVendorTabs();
                if (typeof window.renderMonVendorTabs === 'function') window.renderMonVendorTabs();
                if (typeof window.dispatchEvent === 'function') {
                    window.dispatchEvent(new CustomEvent('jnt_auth_profile_verified', { detail: this._verifiedAuthProfile }));
                }
            } catch (_) { }
        }
    },

    enforceVerifiedSessionIntegrity() {
        if (!this._verifiedAuthProfile || typeof sessionStorage === 'undefined') return this._verifiedAuthProfile;
        const v = this._verifiedAuthProfile;
        if (sessionStorage.getItem('jnt_user_role') !== v.role) {
            console.warn(`[SECURITY] Manipulasi role terdeteksi di sessionStorage! Mengembalikan ke role resmi: ${v.role}`);
            try { sessionStorage.setItem('jnt_user_role', v.role); } catch (_) { }
        }
        if (v.role === 'VENDOR') {
            const currentVendor = sessionStorage.getItem('jnt_user_vendor') || '';
            const currentShort = this.formatVendorShort ? this.formatVendorShort(currentVendor) : currentVendor;
            if (currentShort.toUpperCase() !== v.vendorShort.toUpperCase()) {
                console.warn(`[SECURITY] Manipulasi identitas vendor terdeteksi di sessionStorage! Mengembalikan ke vendor resmi: ${v.vendorName}`);
                try { sessionStorage.setItem('jnt_user_vendor', v.vendorName); } catch (_) { }
            }
        }
        return v;
    },

    getVerifiedRole() {
        if (this._verifiedAuthProfile && this._verifiedAuthProfile.role) {
            this.enforceVerifiedSessionIntegrity();
            return this._verifiedAuthProfile.role;
        }
        const rawRole = (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_user_role') : '') || '';
        return this.normalizeRole ? this.normalizeRole(rawRole) : String(rawRole).toUpperCase();
    },

    assertWritePermission(colName, action = 'write', payload = null, existingDoc = null) {
        const role = this.getVerifiedRole();
        const isMasterCol = String(colName || '').startsWith('master_');
        const isOperationalCol = ['incoming', 'sla_outbound', 'sla_return', 'sla_roundtrip', 'monitoring_4h', 'troubles', 'shifts'].includes(colName);

        // 1. FINANCE: Strictly Read-Only across all operational, master, and user collections
        if (role === 'FINANCE' && (isOperationalCol || isMasterCol || colName === 'users')) {
            throw new Error(`Akses Ditolak (RBAC): Role FINANCE hanya memiliki akses Baca & Export (Read-Only), tidak diizinkan melakukan ${action} pada [${colName}].`);
        }

        // Hierarchical User Management Guard (selaras dengan firestore.rules isTargetRoleManageable)
        if (colName === 'users') {
            const targetRoleRaw = (payload && payload.role) || (existingDoc && existingDoc.role) || '';
            const targetRole = targetRoleRaw ? this.normalizeRole(targetRoleRaw) : '';
            const actorUid = (this._verifiedAuthProfile && this._verifiedAuthProfile.uid) || (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_user_uid') : '') || '';
            const actorUname = (this._verifiedAuthProfile && this._verifiedAuthProfile.username) || (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_username_login') : '') || '';
            const targetUid = (payload && (payload.uid || payload.id)) || (existingDoc && (existingDoc.uid || existingDoc.id)) || '';
            const targetUname = String((payload && payload.username) || (existingDoc && existingDoc.username) || '').toLowerCase().trim();
            const isSelfProfileUpdate = action === 'write'
                && ((actorUid && targetUid && actorUid === targetUid) || (actorUname && targetUname && actorUname === targetUname));

            if (isSelfProfileUpdate) {
                if (existingDoc && existingDoc.role && targetRole && this.normalizeRole(existingDoc.role) !== targetRole) {
                    throw new Error(`Akses Ditolak (Anti-Escalation): Pengguna tidak diizinkan mengubah role akunnya sendiri (${existingDoc.role} ➔ ${targetRole}).`);
                }
                if (role === 'VENDOR' && existingDoc && payload && payload.vendorName && existingDoc.vendorName && payload.vendorName !== existingDoc.vendorName) {
                    throw new Error(`Akses Ditolak (Anti-Escalation): Pengguna VENDOR tidak diizinkan mengganti identitas perusahaan vendornya sendiri.`);
                }
                return true;
            }

            if (['STAFF_VEHICLE_DISPATCH', 'FINANCE', 'VENDOR'].includes(role)) {
                throw new Error(`Akses Ditolak (RBAC): Role ${role} tidak memiliki hak mengakses Manajemen User.`);
            }
            if ((role === 'OWNER' || role === 'ADMIN') && targetRole === 'DEVELOPER') {
                throw new Error(`Akses Ditolak (RBAC): Role ${role} tidak dapat membuat, memodifikasi, atau menghapus akun ber-role DEVELOPER.`);
            }
            if ((role === 'MANAGER' || role === 'ASISTEN_MANAGER') && targetRole && !['SUPERVISOR', 'STAFF_VEHICLE_DISPATCH', 'FINANCE', 'VENDOR'].includes(targetRole)) {
                throw new Error(`Akses Ditolak (RBAC): Role ${role} hanya dapat mengelola akun level SUPERVISOR, STAFF_VEHICLE_DISPATCH, FINANCE, atau VENDOR (tidak dapat mengelola ${targetRole}).`);
            }
            if (role === 'SUPERVISOR' && targetRole && !['STAFF_VEHICLE_DISPATCH', 'VENDOR'].includes(targetRole)) {
                throw new Error(`Akses Ditolak (RBAC): Role SUPERVISOR hanya dapat mengelola akun level STAFF_VEHICLE_DISPATCH atau VENDOR (tidak dapat mengelola ${targetRole}).`);
            }
        }

        // 2. STAFF_VEHICLE_DISPATCH: Bisa input & hapus SLA Vendor + Monitoring 4 Jam (trip collections); dilarang hapus Trouble/Shift & dilarang ubah Master/Users
        const tripCols = ['incoming', 'sla_outbound', 'sla_return', 'sla_roundtrip', 'monitoring_4h'];
        if (role === 'STAFF_VEHICLE_DISPATCH') {
            if (action === 'delete' && !tripCols.includes(colName)) {
                throw new Error(`Akses Ditolak (RBAC): Role STAFF_VEHICLE_DISPATCH tidak memiliki hak menghapus data pada [${colName}].`);
            }
            if (isMasterCol || colName === 'users') {
                throw new Error(`Akses Ditolak (RBAC): Role STAFF_VEHICLE_DISPATCH tidak memiliki akses mengubah [${colName}].`);
            }
        }

        // 3. VENDOR: Bisa input keberangkatan/balikan & update per 4 jam (hanya milik vendor sendiri), DILARANG menghapus SLA Vendor / Monitoring 4 Jam / Trouble
        if (role === 'VENDOR') {
            if (action === 'delete') {
                throw new Error(`Akses Ditolak (RBAC): Role VENDOR tidak diizinkan menghapus data SLA Vendor, Monitoring 4 Jam, maupun Trouble.`);
            }
            if (isMasterCol || colName === 'users' || colName === 'shifts') {
                throw new Error(`Akses Ditolak (RBAC): Role VENDOR tidak diizinkan mengubah koleksi [${colName}].`);
            }
            const scope = this.getActiveVendorScope();
            if (!scope) {
                throw new Error(`Akses Ditolak (RBAC): Identitas vendor tidak terverifikasi.`);
            }
            if (['incoming', 'sla_outbound', 'sla_return', 'sla_roundtrip', 'monitoring_4h', 'troubles'].includes(colName)) {
                const targetDoc = existingDoc || payload;
                if (targetDoc && (targetDoc.vendor || targetDoc.namaVendor) && !this.isItemMatchingVendorScope(targetDoc, scope)) {
                    throw new Error(`Akses Ditolak (Ownership): Role VENDOR (${scope.shortCode}) tidak diizinkan mengakses/mengubah data milik vendor lain.`);
                }
                if (payload && (payload.vendor || payload.namaVendor) && !this.isItemMatchingVendorScope(payload, scope)) {
                    throw new Error(`Akses Ditolak (Ownership): Role VENDOR (${scope.shortCode}) tidak dapat membuat/mengubah data atas nama vendor lain (${payload.vendor || payload.namaVendor}).`);
                }
            }
        }
        return true;
    },

    getActiveVendorScope() {
        const normRole = this.getVerifiedRole();
        if (normRole !== 'VENDOR') return null;

        // Prioritas 1: Gunakan identitas vendor yang sudah terverifikasi dari profil Firestore (_verifiedAuthProfile)
        if (this._verifiedAuthProfile && this._verifiedAuthProfile.role === 'VENDOR' && this._verifiedAuthProfile.vendorName) {
            return {
                raw: this._verifiedAuthProfile.vendorName,
                fullName: this._verifiedAuthProfile.vendorName,
                shortCode: this._verifiedAuthProfile.vendorShort.toUpperCase()
            };
        }

        if (typeof sessionStorage === 'undefined') return null;
        let rawVendor = sessionStorage.getItem('jnt_user_vendor') || '';
        const loginUname = (sessionStorage.getItem('jnt_username_login') || '').toLowerCase().trim();

        // Cek dari cache koleksi users terlebih dahulu agar tidak mudah dimanipulasi via sessionStorage
        const usersList = (this._cachedSubData && this._cachedSubData['users']) || [];
        const foundUser = usersList.find(u => u && String(u.username || u.id || '').toLowerCase().trim() === loginUname);
        if (foundUser && (foundUser.vendorName || foundUser.vendorShort || foundUser.vendor)) {
            rawVendor = foundUser.vendorName || foundUser.vendorShort || foundUser.vendor;
        }

        if (!rawVendor) {
            const fullName = (sessionStorage.getItem('jnt_active_username') || '').trim();
            const tlc = (sessionStorage.getItem('jnt_user_tlc') || '').trim();
            const combinedText = `${fullName} ${loginUname} ${tlc}`.toUpperCase();
            const knownCodes = ['SERYU', 'APL', 'KLS', 'JTS', 'CHIJUN', 'PAL', 'SOLUSI', 'REYA', 'SDE', 'MTI', 'LNP', 'FASTRANS', 'ANUGERAH', 'AB'];
            for (const code of knownCodes) {
                const regex = new RegExp(`(^|[^A-Z0-9])${code}([^A-Z0-9]|$)`, 'i');
                if (regex.test(combinedText) || (code.length >= 4 && combinedText.includes(code))) {
                    rawVendor = code;
                    break;
                }
            }
            if (rawVendor) {
                try { sessionStorage.setItem('jnt_user_vendor', rawVendor); } catch (_) { }
            }
        }

        if (!rawVendor) return null;
        const fullNameNorm = this.normalizeVendorName ? this.normalizeVendorName(rawVendor) : rawVendor;
        const shortCode = this.formatVendorShort ? this.formatVendorShort(fullNameNorm) : rawVendor.toUpperCase();
        return {
            raw: rawVendor,
            fullName: fullNameNorm,
            shortCode: shortCode.toUpperCase()
        };
    },

    isItemMatchingVendorScope(item, scope = null) {
        const activeScope = scope || this.getActiveVendorScope();
        if (!activeScope || !item) return true;

        const itemVendorFull = this.resolveTripVendor
            ? this.resolveTripVendor(item)
            : this.normalizeVendorName(item.vendor || item.namaVendor || '', item.platNomor || '');
        const itemShort = (this.formatVendorShort ? this.formatVendorShort(itemVendorFull) : itemVendorFull).toUpperCase();

        return itemShort === activeScope.shortCode ||
            String(itemVendorFull).toUpperCase() === String(activeScope.fullName).toUpperCase() ||
            String(item.vendor || '').toUpperCase().includes(activeScope.shortCode);
    },

    filterListByActiveVendorScope(colName, list) {
        if (!Array.isArray(list) || list.length === 0) return list || [];
        const scope = this.getActiveVendorScope();
        if (!scope) return list;

        const vendorScopedCols = new Set([
            'incoming',
            'sla_outbound',
            'monitoring_4h',
            'sla_return',
            'sla_roundtrip',
            'troubles',
            'master_fleets'
        ]);
        if (!vendorScopedCols.has(colName)) return list;

        if (colName === 'sla_roundtrip') {
            // Untuk roundtrip yang mungkin tidak menyimpan field vendor langsung, cek juga dari cache incoming/sla_outbound
            const incList = (this._cachedSubData && this._cachedSubData['incoming']) || [];
            const slaList = (this._cachedSubData && this._cachedSubData['sla_outbound']) || [];
            const allowedKode = new Set();
            incList.forEach(i => { if (this.isItemMatchingVendorScope(i, scope)) allowedKode.add(i.kodeTugas || i.id); });
            slaList.forEach(s => { if (this.isItemMatchingVendorScope(s, scope)) allowedKode.add(s.kodeTugas || s.id); });
            return list.filter(rt => rt && (rt.vendor ? this.isItemMatchingVendorScope(rt, scope) : allowedKode.has(rt.kodeTugas || rt.id)));
        }

        return list.filter(item => this.isItemMatchingVendorScope(item, scope));
    },

    saveLocalStore(colName, list) {
        this._cachedSubData = this._cachedSubData || {};
        const cleanList = Array.isArray(list) ? list : [];
        // Simpan data penuh (termasuk URL/data foto) HANYA di RAM memory agar UI reaktif 0ms
        this._cachedSubData[colName] = cleanList;
        if (colName === 'master_fleets') this._fleetVendorMapCache = null;
        if (colName === 'master_drivers') this._driverPhoneMapCache = null;
        this._lsWriteTimers = this._lsWriteTimers || {};
        if (this._lsWriteTimers[colName]) clearTimeout(this._lsWriteTimers[colName]);
        // Jadwalkan serialisasi sessionStorage saat browser idle (650ms debounce + requestIdleCallback)
        // agar JSON.stringify ribuan armada TIDAK pernah membuat scroll/klik patah-patah!
        this._lsWriteTimers[colName] = setTimeout(() => {
            const persistNow = () => {
                try {
                    if (typeof sessionStorage === 'undefined') return;
                    const src = this._cachedSubData[colName] || cleanList;
                    // Fast O(N) shallow strip: hapus foto base64 & slot null (hemat ~70% ukuran JSON & 10x lebih cepat!)
                    const compactList = new Array(src.length);
                    for (let i = 0; i < src.length; i++) {
                        const doc = src[i];
                        if (!doc || typeof doc !== 'object') { compactList[i] = doc; continue; }
                        const hasPhoto = Boolean(doc.fotoSampai || doc.fotoBukti || (typeof doc.foto === 'string' && doc.foto.startsWith('data:image/')));
                        const hasSlots = (colName === 'monitoring_4h' && doc.slots && typeof doc.slots === 'object');
                        if (!hasPhoto && !hasSlots) {
                            compactList[i] = doc;
                            continue;
                        }
                        const shallow = { ...doc };
                        if (shallow.fotoSampai) { shallow.hasFotoSampai = true; shallow.fotoSampai = ''; }
                        if (shallow.fotoBukti) { shallow.fotoBukti = ''; }
                        if (typeof shallow.foto === 'string' && shallow.foto.startsWith('data:image/')) { shallow.hasFoto = true; shallow.foto = ''; }
                        if (hasSlots) {
                            const filledSlots = {};
                            for (const sk in shallow.slots) {
                                if (shallow.slots[sk] !== null && shallow.slots[sk] !== undefined) {
                                    filledSlots[sk] = shallow.slots[sk];
                                }
                            }
                            shallow.slots = filledSlots;
                        }
                        compactList[i] = shallow;
                    }
                    sessionStorage.setItem('jnt_cache_' + colName, JSON.stringify(compactList));
                } catch (_) { }
            };
            if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
                window.requestIdleCallback(persistNow, { timeout: 2000 });
            } else {
                persistNow();
            }
        }, 650);
    },

    async getDoc(colName, docId) {
        console.log(`[SLA UPDATE] READ START for ${colName}/${docId}`);
        let data = null;
        if (window.db) {
            try {
                const docSnap = await window.db.collection(colName).doc(docId).get();
                if (docSnap.exists) {
                    console.log(`[SLA UPDATE] READ FIRESTORE SUCCESS for ${colName}/${docId}`);
                    data = docSnap.data();
                }
            } catch (err) {
                console.warn(`[SLA UPDATE] FIRESTORE ERROR [${colName}/${docId}]: ${err.message}`);
                console.log(`[SLA UPDATE] LOCAL STORAGE FALLBACK used for ${colName}/${docId}`);
            }
        }
        if (!data) {
            const localList = this.getLocalStore(colName);
            const found = localList.find(i => (i.id === docId || i.kodeTugas === docId || i._docId === docId));
            if (found) data = found;
        }
        return data;
    },

    // ----------------------------------------------------
    // OFFLINE SYNC QUEUE - DINONAKTIFKAN (FIREBASE-ONLY MODE)
    // Data tidak pernah antri di device. Jika offline, operasi ditolak.
    // ----------------------------------------------------
    getPendingSyncQueue() { return []; },
    savePendingSyncQueue(queue) { /* FIREBASE-ONLY: no-op */ },
    getPendingSyncCount() { return 0; },
    getSyncConflicts() { return []; },
    saveSyncConflicts(conflicts) { /* FIREBASE-ONLY: no-op */ },

    recordSyncConflict(conflictRecord) { /* FIREBASE-ONLY: no-op */ },
    clearSyncConflict(colName, docId) { /* FIREBASE-ONLY: no-op */ },
    clearAllSyncConflicts() { /* FIREBASE-ONLY: no-op */ },
    enqueuePendingSync(item) { /* FIREBASE-ONLY: no-op */ },
    removePendingSyncItem(colName, docId) { /* FIREBASE-ONLY: no-op */ },

    async retrySyncPending() {
        return { success: true, processed: 0, conflicts: 0, remaining: 0 };
    },

    async flushPendingSyncQueue() {
        const queue = this.getPendingSyncQueue();
        if (!queue.length) return { success: true, processed: 0, conflicts: 0, remaining: 0 };
        if (!window.db) return { success: false, processed: 0, conflicts: 0, remaining: queue.length, error: 'Database offline' };

        let processed = 0;
        let conflictsCount = 0;
        const remainingQueue = [];

        for (const item of queue) {
            try {
                if (item.action === 'delete') {
                    // Cloud Delete Execution
                    await window.db.collection(item.colName).doc(item.docId).delete();
                    console.log(`[SYNC RETRY SUCCESS] Cloud delete confirmed for ${item.colName}/${item.docId}`);

                    // Cloud confirmed: remove from LocalStorage
                    const current = this.getLocalStore(item.colName);
                    const filtered = current.filter(i => (i.id !== item.docId && i.kodeTugas !== item.docId && i._docId !== item.docId));
                    this.saveLocalStore(item.colName, filtered);
                    this.notifyDataMutated({ colName: item.colName, docId: item.docId, action: 'delete', confirmed: true });
                    processed++;
                } else {
                    // Action 'set': Optimistic Concurrency & Anti Last-Write-Wins
                    let cloudDocSnap = null;
                    try {
                        cloudDocSnap = await window.db.collection(item.colName).doc(item.docId).get();
                    } catch (readErr) {
                        console.warn(`[SYNC RETRY] Pre-check read error for ${item.colName}/${item.docId}:`, readErr.message);
                    }

                    if (cloudDocSnap && cloudDocSnap.exists) {
                        const cloudData = cloudDocSnap.data();
                        const cloudUpdatedAt = cloudData.updatedAt ? new Date(cloudData.updatedAt).getTime() : 0;
                        const baseUpdatedAt = item.baseUpdatedAt ? new Date(item.baseUpdatedAt).getTime() : 0;

                        // If server document was modified AFTER the local base timestamp:
                        if (cloudUpdatedAt > 0 && baseUpdatedAt > 0 && cloudUpdatedAt > baseUpdatedAt) {
                            const conflictingFields = [];
                            for (const [key, val] of Object.entries(item.data || {})) {
                                if (['updatedAt', 'syncStatus', 'syncedToCloud', '_syncStatus', 'syncError', '_baseUpdatedAt', '_pendingDelete', '_conflictDetails', '_cloudVersion'].includes(key)) continue;
                                if (cloudData[key] !== undefined && JSON.stringify(cloudData[key]) !== JSON.stringify(val)) {
                                    conflictingFields.push({ field: key, cloudVal: cloudData[key], localVal: val });
                                }
                            }

                            if (conflictingFields.length > 0) {
                                conflictsCount++;
                                console.warn(`[SYNC CONFLICT DETECTED] ${item.colName}/${item.docId}: Server updatedAt (${cloudData.updatedAt}) > baseUpdatedAt (${item.baseUpdatedAt})`);

                                // Record conflict into jnt_conflicts
                                this.recordSyncConflict({
                                    colName: item.colName,
                                    docId: item.docId,
                                    cloudData: cloudData,
                                    localData: item.data,
                                    conflicts: conflictingFields,
                                    baseUpdatedAt: item.baseUpdatedAt,
                                    detectedAt: new Date().toISOString()
                                });

                                // Update local store item to CONFLICT status
                                const current = this.getLocalStore(item.colName);
                                const idx = current.findIndex(i => (i.id === item.docId || i.kodeTugas === item.docId || i._docId === item.docId));
                                if (idx >= 0) {
                                    current[idx].syncStatus = 'CONFLICT';
                                    current[idx]._syncStatus = 'CONFLICT';
                                    current[idx].syncError = `Konflik data: Versi di server (${cloudData.updatedAt}) lebih baru`;
                                    current[idx]._conflictDetails = conflictingFields;
                                    current[idx]._cloudVersion = cloudData;
                                    this.saveLocalStore(item.colName, current);
                                }

                                if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
                                    window.dispatchEvent(new CustomEvent('jnt_sync_conflict', {
                                        detail: {
                                            colName: item.colName,
                                            docId: item.docId,
                                            cloudData,
                                            localData: item.data,
                                            conflicts: conflictingFields
                                        }
                                    }));
                                }

                                // Retain item in queue marked as CONFLICT; do NOT overwrite cloud
                                remainingQueue.push({ ...item, status: 'CONFLICT', error: 'Conflicted with cloud version' });
                                continue;
                            }
                        }
                    }

                    // Safe to write to cloud Firestore
                    const cleanData = { ...item.data };
                    delete cleanData.syncStatus;
                    delete cleanData.syncedToCloud;
                    delete cleanData._syncStatus;
                    delete cleanData.syncError;
                    delete cleanData._baseUpdatedAt;
                    delete cleanData._pendingDelete;
                    delete cleanData._conflictDetails;
                    delete cleanData._cloudVersion;
                    cleanData.updatedAt = new Date().toISOString();

                    await window.db.collection(item.colName).doc(item.docId).set(cleanData, { merge: item.merge !== false });

                    // Update item in local store to SYNCED
                    const current = this.getLocalStore(item.colName);
                    const idx = current.findIndex(i => (i.id === item.docId || i.kodeTugas === item.docId || i._docId === item.docId));
                    if (idx >= 0) {
                        current[idx] = { ...current[idx], ...cleanData, syncStatus: 'SYNCED', syncedToCloud: true, _syncStatus: 'SYNCED' };
                        delete current[idx].syncError;
                        delete current[idx]._conflictDetails;
                        delete current[idx]._cloudVersion;
                        delete current[idx]._pendingDelete;
                        this.saveLocalStore(item.colName, current);
                    }
                    processed++;
                }
            } catch (err) {
                console.warn(`[SYNC RETRY FAILED] ${item.colName}/${item.docId}: ${err.message}`);
                if (item.action === 'delete') {
                    const current = this.getLocalStore(item.colName);
                    const idx = current.findIndex(i => (i.id === item.docId || i.kodeTugas === item.docId || i._docId === item.docId));
                    if (idx >= 0) {
                        current[idx].syncError = `Penghapusan Cloud gagal: ${err.message}`;
                        this.saveLocalStore(item.colName, current);
                    }
                }
                remainingQueue.push({ ...item, error: err.message });
            }
        }

        this.savePendingSyncQueue(remainingQueue);
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
            window.dispatchEvent(new CustomEvent('jnt_sync_queue_updated', { detail: { count: remainingQueue.length, processed, conflicts: conflictsCount } }));
        }
        return { success: true, processed, conflicts: conflictsCount, remaining: remainingQueue.length };
    },

    async resolveSyncConflict(colName, docId, strategy = 'KEEP_CLOUD', customData = null) {
        console.log(`[RESOLVE CONFLICT] ${colName}/${docId} with strategy: ${strategy}`);
        const queue = this.getPendingSyncQueue();
        const queueIdx = queue.findIndex(q => q.colName === colName && q.docId === docId);
        const queuedItem = queueIdx >= 0 ? queue[queueIdx] : null;

        if (strategy === 'KEEP_CLOUD') {
            let cloudData = null;
            if (window.db) {
                try {
                    const snap = await window.db.collection(colName).doc(docId).get();
                    if (snap.exists) cloudData = snap.data();
                } catch (e) { }
            }
            if (!cloudData) {
                const conflict = (this.getSyncConflicts() || []).find(c => c.colName === colName && c.docId === docId);
                if (conflict) cloudData = conflict.cloudData;
            }

            if (cloudData) {
                const current = this.getLocalStore(colName);
                const idx = current.findIndex(i => (i.id === docId || i.kodeTugas === docId || i._docId === docId));
                const syncedObj = { ...cloudData, id: docId, syncStatus: 'SYNCED', syncedToCloud: true, _syncStatus: 'SYNCED' };
                delete syncedObj.syncError;
                delete syncedObj._conflictDetails;
                delete syncedObj._cloudVersion;
                delete syncedObj._pendingDelete;
                if (idx >= 0) {
                    current[idx] = syncedObj;
                } else {
                    current.push(syncedObj);
                }
                this.saveLocalStore(colName, current);
            }

            this.removePendingSyncItem(colName, docId);
            this.clearSyncConflict(colName, docId);

            await this.logAuditEvent({
                waktu: this.formatStandardDateTime(),
                operator: sessionStorage.getItem('jnt_active_username') || "Supervisor",
                shiftId: this.getActiveShiftId(),
                modul: "Conflict Resolution",
                kodeTugas: docId,
                aktivitas: `[RESOLUSI KONFLIK] Diterapkan strategi KEEP_CLOUD untuk ${colName}/${docId}`
            });

            this.notifyDataMutated({ colName, docId, action: 'resolve_conflict', strategy: 'KEEP_CLOUD' });
            return { success: true, strategy: 'KEEP_CLOUD' };

        } else if (strategy === 'OVERWRITE_CLOUD') {
            const current = this.getLocalStore(colName);
            const localItem = current.find(i => (i.id === docId || i.kodeTugas === docId || i._docId === docId));
            const payload = localItem ? { ...localItem } : (queuedItem ? { ...queuedItem.data } : {});

            delete payload.syncStatus;
            delete payload.syncedToCloud;
            delete payload._syncStatus;
            delete payload.syncError;
            delete payload._conflictDetails;
            delete payload._cloudVersion;
            delete payload._baseUpdatedAt;
            delete payload._pendingDelete;
            payload.updatedAt = new Date().toISOString();

            if (window.db) {
                await window.db.collection(colName).doc(docId).set(payload, { merge: true });
            }

            const idx = current.findIndex(i => (i.id === docId || i.kodeTugas === docId || i._docId === docId));
            if (idx >= 0) {
                current[idx] = { ...current[idx], ...payload, syncStatus: 'SYNCED', syncedToCloud: true, _syncStatus: 'SYNCED' };
                delete current[idx].syncError;
                delete current[idx]._conflictDetails;
                delete current[idx]._cloudVersion;
                delete current[idx]._pendingDelete;
                this.saveLocalStore(colName, current);
            }

            this.removePendingSyncItem(colName, docId);
            this.clearSyncConflict(colName, docId);

            await this.logAuditEvent({
                waktu: this.formatStandardDateTime(),
                operator: sessionStorage.getItem('jnt_active_username') || "Supervisor",
                shiftId: this.getActiveShiftId(),
                modul: "Conflict Resolution",
                kodeTugas: docId,
                aktivitas: `[RESOLUSI KONFLIK] Diterapkan strategi OVERWRITE_CLOUD (Manual Override) untuk ${colName}/${docId}`
            });

            this.notifyDataMutated({ colName, docId, action: 'resolve_conflict', strategy: 'OVERWRITE_CLOUD' });
            return { success: true, strategy: 'OVERWRITE_CLOUD' };

        } else if (strategy === 'MERGE') {
            const mergedPayload = { ...(customData || {}) };
            delete mergedPayload.syncStatus;
            delete mergedPayload.syncedToCloud;
            delete mergedPayload._syncStatus;
            delete mergedPayload.syncError;
            delete mergedPayload._conflictDetails;
            delete mergedPayload._cloudVersion;
            delete mergedPayload._pendingDelete;
            mergedPayload.updatedAt = new Date().toISOString();

            if (window.db) {
                await window.db.collection(colName).doc(docId).set(mergedPayload, { merge: true });
            }

            const current = this.getLocalStore(colName);
            const idx = current.findIndex(i => (i.id === docId || i.kodeTugas === docId || i._docId === docId));
            if (idx >= 0) {
                current[idx] = { ...current[idx], ...mergedPayload, syncStatus: 'SYNCED', syncedToCloud: true, _syncStatus: 'SYNCED' };
                delete current[idx].syncError;
                delete current[idx]._conflictDetails;
                delete current[idx]._cloudVersion;
                delete current[idx]._pendingDelete;
                this.saveLocalStore(colName, current);
            }

            this.removePendingSyncItem(colName, docId);
            this.clearSyncConflict(colName, docId);

            await this.logAuditEvent({
                waktu: this.formatStandardDateTime(),
                operator: sessionStorage.getItem('jnt_active_username') || "Supervisor",
                shiftId: this.getActiveShiftId(),
                modul: "Conflict Resolution",
                kodeTugas: docId,
                aktivitas: `[RESOLUSI KONFLIK] Diterapkan strategi MERGE untuk ${colName}/${docId}`
            });

            this.notifyDataMutated({ colName, docId, action: 'resolve_conflict', strategy: 'MERGE' });
            return { success: true, strategy: 'MERGE' };
        }
    },

    // Helper: Batas waktu tunggu konfirmasi Server Firestore (Server ACK Timeout)
    // Mencegah proses menggantung selamanya saat perangkat terhubung ke Wi-Fi tanpa internet (zombie connection)
    _withFirestoreTimeout(promise, opLabel = 'Operasi Firestore', timeoutMs = 15000) {
        return new Promise((resolve, reject) => {
            let settled = false;
            const timer = setTimeout(() => {
                if (!settled) {
                    settled = true;
                    reject(new Error(`${opLabel} gagal: Server Cloud Firestore tidak merespons dalam ${Math.round(timeoutMs / 1000)} detik. Periksa koneksi internet Anda dan coba lagi.`));
                }
            }, timeoutMs);

            promise.then(res => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    resolve(res);
                }
            }).catch(err => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    reject(err);
                }
            });
        });
    },

    _sanitizeCloudPayload(data) {
        const cloudPayload = { ...data };
        delete cloudPayload.syncStatus;
        delete cloudPayload.syncedToCloud;
        delete cloudPayload._syncStatus;
        delete cloudPayload.syncError;
        delete cloudPayload._baseUpdatedAt;
        delete cloudPayload._pendingDelete;
        delete cloudPayload._conflictDetails;
        delete cloudPayload._cloudVersion;
        cloudPayload.updatedAt = cloudPayload.updatedAt || new Date().toISOString();
        return cloudPayload;
    },

    /**
     * ⚡ ATOMIC WRITEBATCH ENGINE (Prioritas 2)
     * Menjalankan sekumpulan operasi set/delete lintas koleksi secara ATOMIK ke Cloud Firestore.
     * Menunggu konfirmasi Server ACK sebelum memperbarui cache lokal (RAM & localStorage).
     * @param {Array<{type: 'set'|'delete', colName: string, docId: string, data?: object, merge?: boolean}>} operations
     */
    async commitAtomicBatch(operations = [], timeoutMs = 20000) {
        if (!Array.isArray(operations) || operations.length === 0) return { committed: 0 };

        if (!navigator.onLine) {
            throw new Error('Tidak ada koneksi internet. Data tidak dapat disimpan ke Cloud Firestore. Hubungkan ke internet dan coba lagi.');
        }
        if (!window.db) {
            throw new Error('Database Cloud Firestore belum terhubung. Periksa koneksi internet Anda.');
        }

        const MAX_OPS_PER_BATCH = 450; // Batas resmi Firestore adalah 500 operasi per WriteBatch
        let totalCommitted = 0;

        for (const op of operations) {
            if (!op || !op.colName || !op.docId) continue;
            this.assertWritePermission(op.colName, op.type === 'delete' ? 'delete' : 'write', op.data || null);
        }

        for (let i = 0; i < operations.length; i += MAX_OPS_PER_BATCH) {
            const chunk = operations.slice(i, i + MAX_OPS_PER_BATCH);
            const batch = window.db.batch();

            chunk.forEach(op => {
                if (!op || !op.colName || !op.docId) return;
                const ref = window.db.collection(op.colName).doc(String(op.docId).trim());
                if (op.type === 'delete') {
                    batch.delete(ref);
                } else {
                    const cleanPayload = this._sanitizeCloudPayload(op.data || {});
                    batch.set(ref, cleanPayload, { merge: op.merge !== false });
                    op._cleanPayload = cleanPayload;
                }
            });

            // Tunggu konfirmasi ACK resmi dari server Cloud Firestore
            await this._withFirestoreTimeout(
                batch.commit(),
                `Batch Write Firestore (${chunk.length} dokumen)`,
                timeoutMs
            );

            // Hanya update cache lokal SETELAH server Firestore mengonfirmasi batch.commit() berhasil!
            const mutatedCols = new Map();
            chunk.forEach(op => {
                if (!op || !op.colName || !op.docId) return;
                const colName = op.colName;
                const docId = String(op.docId).trim();
                if (!mutatedCols.has(colName)) {
                    mutatedCols.set(colName, [...(this.getLocalStore(colName) || [])]);
                }
                const list = mutatedCols.get(colName);

                if (op.type === 'delete') {
                    const filtered = list.filter(item => (item.id !== docId && item.kodeTugas !== docId && item._docId !== docId));
                    mutatedCols.set(colName, filtered);
                } else {
                    const updatedObj = {
                        id: docId,
                        ...(op._cleanPayload || op.data || {}),
                        syncStatus: 'SYNCED',
                        syncedToCloud: true,
                        _syncStatus: 'SYNCED'
                    };
                    const idx = list.findIndex(item => (item.id === docId || item.kodeTugas === docId || item._docId === docId));
                    if (idx >= 0) {
                        list[idx] = (op.merge !== false) ? { ...list[idx], ...updatedObj } : updatedObj;
                    } else {
                        list.unshift(updatedObj);
                    }
                }
            });

            mutatedCols.forEach((updatedList, colName) => {
                this.saveLocalStore(colName, updatedList);
                this.notifyDataMutated({ colName, action: 'batch_commit', syncStatus: 'SYNCED' });
            });

            totalCommitted += chunk.length;
        }

        return { committed: totalCommitted };
    },

    async saveDoc(colName, docId, data, merge = false) {
        console.log(`[FIREBASE-ONLY] START WRITE [${colName}/${docId}]`, data);

        // Validasi RBAC & Ownership sebelum menulis ke Firestore
        const existingLocal = ((this._cachedSubData && this._cachedSubData[colName]) || []).find(i => (i.id === docId || i.kodeTugas === docId || i._docId === docId)) || null;
        this.assertWritePermission(colName, 'write', data, existingLocal);

        // ⚡ FIREBASE-ONLY: Cek koneksi internet sebelum menulis
        if (!navigator.onLine) {
            const errMsg = 'Tidak ada koneksi internet. Data tidak dapat disimpan. Hubungkan ke internet dan coba lagi.';
            console.error(`[FIREBASE-ONLY] REJECTED - Offline: [${colName}/${docId}]`);
            throw new Error(errMsg);
        }

        if (!window.db) {
            const errMsg = 'Database Firebase tidak terhubung. Periksa koneksi internet Anda.';
            console.error(`[FIREBASE-ONLY] REJECTED - DB not initialized: [${colName}/${docId}]`);
            throw new Error(errMsg);
        }

        const cloudPayload = this._sanitizeCloudPayload(data);

        // Tulis langsung ke Firestore dan tunggu konfirmasi Server ACK (dengan proteksi timeout koneksi menggantung)
        await this._withFirestoreTimeout(
            window.db.collection(colName).doc(docId).set(cloudPayload, { merge: merge }),
            `Simpan Data [${colName}/${docId}]`,
            15000
        );
        console.log(`[FIREBASE] WRITE SUCCESS [${colName}/${docId}]`);

        const updatedObj = {
            id: docId,
            ...cloudPayload,
            syncStatus: 'SYNCED',
            syncedToCloud: true,
            _syncStatus: 'SYNCED'
        };

        // Update in-memory & persistent cache HANYA SETELAH server Firestore mengonfirmasi penyimpanan
        const currentList = this.getLocalStore(colName) || [];
        const idx = currentList.findIndex(i => (i.id === docId || i.kodeTugas === docId || i._docId === docId));
        if (idx >= 0) {
            if (merge) {
                const prevItem = currentList[idx] || {};
                const mergedSlots = (prevItem.slots || updatedObj.slots)
                    ? { ...(prevItem.slots || {}), ...(updatedObj.slots || {}) }
                    : undefined;
                currentList[idx] = {
                    ...prevItem,
                    ...updatedObj,
                    ...(mergedSlots ? { slots: mergedSlots } : {})
                };
            } else {
                currentList[idx] = updatedObj;
            }
        } else {
            currentList.unshift(updatedObj);
        }
        this.saveLocalStore(colName, currentList);

        this.notifyDataMutated({ colName, docId, action: 'save', data: updatedObj, syncStatus: 'SYNCED' });
        return updatedObj;
    },

    async deleteDoc(colName, docId) {
        console.log(`[FIREBASE] START DELETE [${colName}/${docId}]`);

        // Validasi RBAC sebelum menghapus dari Firestore
        this.assertWritePermission(colName, 'delete', null, null);

        if (!navigator.onLine) {
            const errMsg = 'Tidak ada koneksi internet. Data tidak dapat dihapus. Hubungkan ke internet dan coba lagi.';
            console.error(`[FIREBASE] DELETE REJECTED - Offline: [${colName}/${docId}]`);
            throw new Error(errMsg);
        }

        if (!window.db) {
            const errMsg = 'Database Firebase tidak terhubung. Periksa koneksi internet Anda.';
            console.error(`[FIREBASE] DELETE REJECTED - DB not initialized: [${colName}/${docId}]`);
            throw new Error(errMsg);
        }

        await this._withFirestoreTimeout(
            window.db.collection(colName).doc(docId).delete(),
            `Hapus Data [${colName}/${docId}]`,
            15000
        );
        console.log(`[FIREBASE] DELETE SUCCESS [${colName}/${docId}]`);

        // Hapus dari in-memory & persistent cache setelah server mengonfirmasi
        const currentList = this.getLocalStore(colName) || [];
        const filtered = currentList.filter(i => (i.id !== docId && i.kodeTugas !== docId && i._docId !== docId));
        this.saveLocalStore(colName, filtered);

        this.notifyDataMutated({ colName, docId, action: 'delete', confirmed: true });
        return { success: true, confirmed: true };
    },

    // ----------------------------------------------------
    // HELPER: SLOT TIME CALCULATION & NORMALIZATION
    // ----------------------------------------------------
    /** Urutan 42 slot monitoring (7 hari x 6 slot @4 jam) */
    getMonitoringSlotKeys() {
        return [
            '00:00', '04:00', '08:00', '12:00', '16:00', '20:00',
            'D2_00:00', 'D2_04:00', 'D2_08:00', 'D2_12:00', 'D2_16:00', 'D2_20:00',
            'D3_00:00', 'D3_04:00', 'D3_08:00', 'D3_12:00', 'D3_16:00', 'D3_20:00',
            'D4_00:00', 'D4_04:00', 'D4_08:00', 'D4_12:00', 'D4_16:00', 'D4_20:00',
            'D5_00:00', 'D5_04:00', 'D5_08:00', 'D5_12:00', 'D5_16:00', 'D5_20:00',
            'D6_00:00', 'D6_04:00', 'D6_08:00', 'D6_12:00', 'D6_16:00', 'D6_20:00',
            'D7_00:00', 'D7_04:00', 'D7_08:00', 'D7_12:00', 'D7_16:00', 'D7_20:00'
        ];
    },

    /**
     * Parser tanggal & jam universal J&T TMS yang mendukung copy-paste dari sumber/file manapun:
     *  - "MM-DD-YYYY HH:mm" (format standar sistem, misal: "10-29-2026 17:20")
     *  - "MM/DD/YYYY HH:mm" / "MM/DD/YYYY hh:mm:ss AM/PM" (format Excel US / Google Sheets)
     *  - "DD/MM/YYYY HH:mm" / "DD-MM-YYYY HH.mm" / "DD.MM.YYYY HH:mm WIB" (format Indonesia / Eropa)
     *  - "YYYY-MM-DD HH:mm:ss" / "YYYY/MM/DD HH:mm" / ISO "YYYY-MM-DDTHH:mm" (format database / sistem)
     *  - Nama bulan Indonesia & Inggris ("29 Okt 2026 17:20", "Sabtu, 28 November 2026 15:48:07 WIB", "Oct 29, 2026 5:20 PM")
     *  - Hanya jam ("17:20", "17.20", "17:20 WIB", "5:20 PM") -> otomatis digabung dengan tanggal hari ini / referensi
     *  - Excel serial date number (misal: 46324.72222)
     */
    parseStandardDate(value, referenceDate = null) {
        if (value === null || value === undefined || value === '') return null;
        if (value instanceof Date) return isNaN(value.getTime()) ? null : value;
        if (typeof value === 'number') {
            // Deteksi Excel serial number (antara tahun 2000 s/d 2100: ~36526 s/d ~73050)
            if (value > 30000 && value < 80000) {
                // Pure UTC rounded seconds math: bebas bias zona waktu & bebas truncating 09:30 -> 09:29
                const totalSec = Math.round((value - 25569) * 86400);
                const d = new Date(totalSec * 1000);
                return new Date(
                    d.getUTCFullYear(),
                    d.getUTCMonth(),
                    d.getUTCDate(),
                    d.getUTCHours(),
                    d.getUTCMinutes(),
                    d.getUTCSeconds()
                );
            }
            const d = new Date(value);
            return isNaN(d.getTime()) ? null : d;
        }

        let s = String(value).trim();
        if (!s || /^(kosong|belum|nihil|onroad|on\s*road|-|—|null|undefined|n\/a)$/i.test(s)) return null;

        // Bersihkan karakter kutip, tab, kurung, nama hari, dan label zona waktu (WIB/WITA/WIT) dari hasil copy-paste
        s = s.replace(/^["'\[\(\s]+|["'\]\)\s]+$/g, '')
            .replace(/[\t\r\n]+/g, ' ')
            .replace(/^(?:senin|selasa|rabu|kamis|jumat|jum'at|sabtu|minggu|ahad|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s*,\s*/i, '')
            .replace(/\b(?:pukul|pkl\.?|jam)\s+/gi, '')
            .replace(/\s*\(?\b(?:WIB|WITA|WIT|UTC\+7|GMT\+7)\b\)?/gi, '')
            .replace(/\s+/g, ' ')
            .trim();

        // Cek jika string adalah angka serial Excel murni (misal "46324.72222")
        if (/^\d{5}(?:\.\d+)?$/.test(s)) {
            const numVal = parseFloat(s);
            if (!isNaN(numVal) && numVal > 30000 && numVal < 80000) {
                return this.parseStandardDate(numVal);
            }
        }

        // Helper konversi jam 12-hour (AM/PM atau Pagi/Siang/Sore/Malam) ke 24-hour
        const applyMeridiem = (hh, ampmRaw) => {
            if (!ampmRaw) return hh;
            const ap = String(ampmRaw).toUpperCase().replace(/\./g, '').trim();
            if ((ap === 'PM' || ap === 'SORE' || ap === 'MALAM') && hh < 12) return hh + 12;
            if ((ap === 'AM' || ap === 'PAGI') && hh === 12) return 0;
            if (ap === 'SIANG' && hh >= 1 && hh <= 5) return hh + 12;
            return hh;
        };

        // 1. Format ISO / YYYY-MM-DD atau YYYY/MM/DD (dengan atau tanpa jam & AM/PM)
        const isoMatch = s.match(/^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})(?:[T,\s]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2})(?:\.\d+)?)?\s*(AM|PM|A\.M\.|P\.M\.|PAGI|SIANG|SORE|MALAM)?)?/i);
        if (isoMatch) {
            const y = parseInt(isoMatch[1], 10);
            const m = parseInt(isoMatch[2], 10);
            const day = parseInt(isoMatch[3], 10);
            let hh = isoMatch[4] !== undefined ? parseInt(isoMatch[4], 10) : 0;
            const mm = isoMatch[5] !== undefined ? parseInt(isoMatch[5], 10) : 0;
            const ss = isoMatch[6] !== undefined ? parseInt(isoMatch[6], 10) : 0;
            hh = applyMeridiem(hh, isoMatch[7]);
            const d = new Date(y, m - 1, day, hh, mm, ss);
            return isNaN(d.getTime()) ? null : d;
        }

        // 2. Format dengan Nama Bulan Indonesia / Inggris (misal: "29 Okt 2026 17:20", "28 November 2026 15.48", "Oct 29, 2026 5:20 PM", "29-Oct-2026 17:20")
        const MONTH_MAP = {
            jan: 0, januari: 0, january: 0,
            feb: 1, peb: 1, februari: 1, pebruari: 1, february: 1,
            mar: 2, maret: 2, march: 2,
            apr: 3, april: 3,
            mei: 4, may: 4,
            jun: 5, juni: 5, june: 5,
            jul: 6, juli: 6, july: 6,
            agu: 7, agt: 7, agustus: 7, aug: 7, august: 7,
            sep: 8, sept: 8, september: 8,
            okt: 9, oktober: 9, oct: 9, october: 9,
            nov: 10, nop: 10, november: 10, nopember: 10,
            des: 11, desember: 11, dec: 11, december: 11
        };
        const dmYText = s.match(/^(\d{1,2})[\s\-\/.,]+([a-zA-Z]{3,10})[\s\-\/.,]+(\d{2,4})(?:[,\s]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*(AM|PM|A\.M\.|P\.M\.|PAGI|SIANG|SORE|MALAM)?)?/i);
        if (dmYText) {
            const mKey = dmYText[2].toLowerCase();
            if (MONTH_MAP[mKey] !== undefined) {
                const day = parseInt(dmYText[1], 10);
                let y = parseInt(dmYText[3], 10);
                if (y < 100) y += 2000;
                let hh = dmYText[4] !== undefined ? parseInt(dmYText[4], 10) : 0;
                const mm = dmYText[5] !== undefined ? parseInt(dmYText[5], 10) : 0;
                const ss = dmYText[6] !== undefined ? parseInt(dmYText[6], 10) : 0;
                hh = applyMeridiem(hh, dmYText[7]);
                const d = new Date(y, MONTH_MAP[mKey], day, hh, mm, ss);
                if (!isNaN(d.getTime())) return d;
            }
        }
        const mdYText = s.match(/^([a-zA-Z]{3,10})[\s\-\/.,]+(\d{1,2})(?:[\s\-\/.,]+(\d{2,4}))?(?:[,\s]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*(AM|PM|A\.M\.|P\.M\.|PAGI|SIANG|SORE|MALAM)?)?/i);
        if (mdYText) {
            const mKey = mdYText[1].toLowerCase();
            if (MONTH_MAP[mKey] !== undefined) {
                const day = parseInt(mdYText[2], 10);
                let y = mdYText[3] ? parseInt(mdYText[3], 10) : new Date().getFullYear();
                if (y < 100) y += 2000;
                let hh = mdYText[4] !== undefined ? parseInt(mdYText[4], 10) : 0;
                const mm = mdYText[5] !== undefined ? parseInt(mdYText[5], 10) : 0;
                const ss = mdYText[6] !== undefined ? parseInt(mdYText[6], 10) : 0;
                hh = applyMeridiem(hh, mdYText[7]);
                const d = new Date(y, MONTH_MAP[mKey], day, hh, mm, ss);
                if (!isNaN(d.getTime())) return d;
            }
        }

        // 3. Format HANYA JAM (misal user copas "17:20", "17.20", "17:20:00", "5:20 PM") -> gabungkan dengan tanggal hari ini / referenceDate
        const timeOnlyMatch = s.match(/^(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*(AM|PM|A\.M\.|P\.M\.|PAGI|SIANG|SORE|MALAM)?$/i);
        if (timeOnlyMatch) {
            const base = (referenceDate instanceof Date && !isNaN(referenceDate.getTime())) ? referenceDate : new Date();
            let hh = parseInt(timeOnlyMatch[1], 10);
            const mm = parseInt(timeOnlyMatch[2], 10);
            const ss = timeOnlyMatch[3] !== undefined ? parseInt(timeOnlyMatch[3], 10) : 0;
            hh = applyMeridiem(hh, timeOnlyMatch[4]);
            if (hh >= 0 && hh < 24 && mm >= 0 && mm < 60) {
                return new Date(base.getFullYear(), base.getMonth(), base.getDate(), hh, mm, ss);
            }
        }

        // 4. Format numerik MM-DD-YYYY / MM/DD/YYYY / DD/MM/YYYY / DD-MM-YYYY / DD.MM.YYYY
        const m = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})(?:[\/\-\.](\d{2,4}))?(?:[,\sT]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*(AM|PM|A\.M\.|P\.M\.|PAGI|SIANG|SORE|MALAM)?)?$/i);
        if (m) {
            const p1 = parseInt(m[1], 10);
            const p2 = parseInt(m[2], 10);
            let y = m[3] ? parseInt(m[3], 10) : new Date().getFullYear();
            if (y < 100) y += 2000;
            let hh = m[4] !== undefined ? parseInt(m[4], 10) : 0;
            const mm = m[5] !== undefined ? parseInt(m[5], 10) : 0;
            const ss = m[6] !== undefined ? parseInt(m[6], 10) : 0;
            hh = applyMeridiem(hh, m[7]);

            let monthIdx, day;
            if (p1 > 12) {
                day = p1;
                monthIdx = p2 - 1;
            } else if (p2 > 12) {
                monthIdx = p1 - 1;
                day = p2;
            } else if (p1 === p2) {
                monthIdx = p1 - 1;
                day = p2;
            } else {
                // Disambiguasi cerdas MM-DD vs DD-MM (mencegah "03/12/2026" = 3 Des terbaca 12 Maret -> OVERDUE 6400 jam!)
                const ref = (referenceDate instanceof Date && !isNaN(referenceDate.getTime())) ? referenceDate : new Date();
                const refMs = ref.getTime();
                const candMD = new Date(y, p1 - 1, p2, hh, mm, ss);
                const candDM = new Date(y, p2 - 1, p1, hh, mm, ss);
                const diffMD = Math.abs(candMD.getTime() - refMs);
                const diffDM = Math.abs(candDM.getTime() - refMs);
                const DAY_MS = 86400000;
                const usesSlashOrDot = /[\/\.]/.test(m[0].slice(0, 10));

                // Jika salah satu interpretasi dekat dengan waktu operasional saat ini (<= 45 hari)
                // sementara interpretasi satunya terpaut jauh (> 45 hari), pilih yang dekat!
                if (diffDM <= 45 * DAY_MS && diffMD > 45 * DAY_MS) {
                    monthIdx = p2 - 1;
                    day = p1;
                } else if (diffMD <= 45 * DAY_MS && diffDM > 45 * DAY_MS) {
                    monthIdx = p1 - 1;
                    day = p2;
                } else if (usesSlashOrDot && diffDM <= diffMD) {
                    // Format slash/titik (DD/MM/YYYY) standar Indonesia
                    monthIdx = p2 - 1;
                    day = p1;
                } else {
                    monthIdx = p1 - 1;
                    day = p2;
                }
            }

            const d = new Date(y, monthIdx, day, hh, mm, ss);
            return isNaN(d.getTime()) ? null : d;
        }

        const d = new Date(s);
        return isNaN(d.getTime()) ? null : d;
    },

    /**
     * Format waktu standar operasional J&T TMS: "MM-DD-YYYY HH:mm" (contoh: "10-29-2026 17:20")
     */
    formatStandardDateTime(input = new Date(), referenceDate = null) {
        if (input === null || input === undefined || input === '') return '';
        if (typeof input === 'string') {
            const trimmed = input.trim();
            if (!trimmed || /^(-|—|kosong|belum|nihil|null|undefined|n\/a)$/i.test(trimmed)) return trimmed === '-' ? '-' : '';
        }
        const d = this.parseStandardDate(input, referenceDate);
        if (!d) return typeof input === 'string' ? input.replace(/\s*WIB$/i, '').trim() : '';
        const pad = (n) => String(n).padStart(2, '0');
        return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    },

    parseMonitoringDate(value) {
        return this.parseStandardDate(value);
    },

    /** Ambil jam (0-23) dari string waktu apa pun; fallback ke parsing "HH:MM" sederhana */
    _extractHour(timeStr) {
        const d = this.parseMonitoringDate(timeStr);
        if (d) return d.getHours();
        let hour = 0;
        const str = String(timeStr || '').trim();
        const spaceParts = str.split(' ');
        const clockPart = spaceParts.length > 1 ? spaceParts[1] : spaceParts[0];
        if (clockPart && /[:.]/.test(clockPart)) {
            hour = parseInt(clockPart.split(/[:.]/)[0], 10);
        }
        return isNaN(hour) ? 0 : hour;
    },

    getSlotForTime(timeStr) {
        if (!timeStr) return "00:00";
        const hour = this._extractHour(timeStr);

        if (hour >= 0 && hour < 4) return "00:00";
        if (hour >= 4 && hour < 8) return "04:00";
        if (hour >= 8 && hour < 12) return "08:00";
        if (hour >= 12 && hour < 16) return "12:00";
        if (hour >= 16 && hour < 20) return "16:00";
        return "20:00";
    },

    getDepartureSlotIndex(jamBerangkatStr) {
        if (!jamBerangkatStr) return 0;
        const hour = this._extractHour(jamBerangkatStr);

        if (hour >= 4 && hour < 8) return 1;
        if (hour >= 8 && hour < 12) return 2;
        if (hour >= 12 && hour < 16) return 3;
        if (hour >= 16 && hour < 20) return 4;
        if (hour >= 20) return 5;
        return 0;
    },

    isOutJakartaSlot(sVal) {
        if (!sVal || typeof sVal !== 'object') return false;
        const loc = String(sVal.lokasi || '').toUpperCase().trim();
        const ket = String(sVal.keterangan || '').toUpperCase().trim();
        return loc === "OUT JKT999" || loc === "OUT JAKARTA" || loc === "OUT GATEWAY" ||
            loc.includes("OUT JKT") || loc.includes("OUT JAKARTA") || loc.includes("OUT GATEWAY") ||
            loc.startsWith("OUT ") ||
            ket === "KEBERANGKATAN AWAL" || ket === "KEBERANGKATAN BALIKAN";
    },

    /** Index slot tempat OUT JAKARTA tercatat (-1 jika tidak ada) */
    getOutJakartaSlotIndex(item) {
        const slots = (item && item.slots && typeof item.slots === 'object') ? item.slots : {};
        const keys = this.getMonitoringSlotKeys();
        for (let i = 0; i < keys.length; i++) {
            if (this.isOutJakartaSlot(slots[keys[i]])) return i;
        }
        return -1;
    },

    /**
     * Index slot paling awal yang BOLEH diisi update posisi 4 jam.
     * Aturan: update posisi harus SETELAH OUT JAKARTA (slot OUT JAKARTA & sebelumnya terkunci).
     */
    getMinCheckinSlotIndex(item) {
        const outIdx = this.getOutJakartaSlotIndex(item);
        if (outIdx >= 0) return outIdx + 1;
        return this.getDepartureSlotIndex(item && item.jamBerangkat);
    },

    /**
     * Hitung index slot (0-23) dari waktu check-in relatif terhadap tanggal berangkat.
     * Hari 1 = tanggal berangkat. Return null jika tanggal tidak terbaca, -1 jika sebelum hari berangkat.
     */
    getCheckinSlotIndexByTime(jamBerangkatStr, checkinTime) {
        const dep = this.parseMonitoringDate(jamBerangkatStr);
        const t = this.parseMonitoringDate(checkinTime);
        if (!dep || !t) return null;
        const d0 = new Date(dep.getFullYear(), dep.getMonth(), dep.getDate());
        const d1 = new Date(t.getFullYear(), t.getMonth(), t.getDate());
        const dayDiff = Math.round((d1 - d0) / 86400000);
        if (dayDiff < 0) return -1;
        return dayDiff * 6 + Math.floor(t.getHours() / 4);
    },

    normalizeMonitoringSlots(item) {
        if (!item || !item.slots) return item;
        const slots = { ...item.slots };
        let modified = false;

        const slotKeys = ["00:00", "04:00", "08:00", "12:00", "16:00", "20:00"];
        for (const sKey of slotKeys) {
            const sVal = slots[sKey];
            if (sVal && sVal.jamUpdateAktual && (sVal.lokasi === "OUT JKT999" || sVal.lokasi === "OUT JAKARTA" || sVal.keterangan === "Keberangkatan Awal" || String(sVal.lokasi || '').toUpperCase().includes('OUT JKT'))) {
                const correctKey = this.getSlotForTime(sVal.jamUpdateAktual);
                if (correctKey !== sKey) {
                    if (!slots[correctKey]) {
                        slots[correctKey] = sVal;
                        slots[sKey] = null;
                        modified = true;
                    }
                }
            }
        }

        // Pindahkan update posisi yang (salah) tercatat SEBELUM OUT JAKARTA ke slot setelahnya.
        // Armada tidak mungkin sudah di tol sebelum OUT JAKARTA.
        const keys24 = this.getMonitoringSlotKeys();
        const outIdx = keys24.findIndex(k => this.isOutJakartaSlot(slots[k]));
        if (outIdx > 0) {
            const depStr = (slots[keys24[outIdx]] && slots[keys24[outIdx]].jamUpdateAktual) || item.jamBerangkat;
            const isFilled = (k) => !!(slots[k] && typeof slots[k] === 'object' && slots[k].lokasi);
            for (let i = 0; i < outIdx; i++) {
                const origKey = keys24[i];
                const v = slots[origKey];
                if (!(v && typeof v === 'object' && v.lokasi)) continue;

                let start = this.getCheckinSlotIndexByTime(depStr, v.jamUpdateAktual);
                if (start === null || start <= outIdx) start = outIdx + 1;
                let target = -1;
                for (let j = start; j < keys24.length; j++) {
                    if (!isFilled(keys24[j])) { target = j; break; }
                }
                if (target === -1) {
                    for (let j = outIdx + 1; j < Math.min(start, keys24.length); j++) {
                        if (!isFilled(keys24[j])) { target = j; break; }
                    }
                }
                if (target >= 0) {
                    slots[keys24[target]] = v;
                    slots[origKey] = null;
                    modified = true;
                }
            }
        }

        return modified ? { ...item, slots } : item;
    },

    // ----------------------------------------------------
    // GLOBAL CASCADE DELETION ENGINE (v6) — SHORT-TTL SESSION TOMBSTONE (3 MENIT)
    // Tidak lagi menyimpan tombstone permanen di localStorage (yang sebelumnya menyembunyikan data
    // jika kode tugas yang pernah dihapus di-upload ulang dari browser/perangkat lain!)
    // ----------------------------------------------------
    _deletedTripIdsMap: null,
    _TOMBSTONE_TTL_MS: 180000, // 3 menit — cukup mencegah race-condition in-flight saat bulk delete

    _getDeletedTripIdsSet() {
        const now = Date.now();
        if (!this._deletedTripIdsMap) {
            this._deletedTripIdsMap = new Map();
            try {
                // Bersihkan legacy permanent tombstone di localStorage agar data resmi dari DB/Hosting tidak tersembunyi!
                if (typeof localStorage !== 'undefined') {
                    localStorage.removeItem('jnt_deleted_trip_ids');
                }
                if (typeof sessionStorage !== 'undefined') {
                    const raw = sessionStorage.getItem('jnt_deleted_trip_ids_ttl');
                    if (raw) {
                        const parsed = JSON.parse(raw);
                        if (parsed && typeof parsed === 'object') {
                            for (const [id, exp] of Object.entries(parsed)) {
                                if (id && Number(exp) > now) {
                                    this._deletedTripIdsMap.set(String(id).trim(), Number(exp));
                                }
                            }
                        }
                    }
                }
            } catch (_) { }
        }
        const active = new Set();
        let pruned = false;
        this._deletedTripIdsMap.forEach((exp, id) => {
            if (exp > now) active.add(id);
            else {
                this._deletedTripIdsMap.delete(id);
                pruned = true;
            }
        });
        if (pruned) {
            try {
                if (typeof sessionStorage !== 'undefined') {
                    sessionStorage.setItem('jnt_deleted_trip_ids_ttl', JSON.stringify(Object.fromEntries(this._deletedTripIdsMap)));
                }
            } catch (_) { }
        }
        return active;
    },

    _markTripAsDeleted(kodeTugas, kodeBalikan = '') {
        if (!kodeTugas) return;
        this._getDeletedTripIdsSet();
        const exp = Date.now() + this._TOMBSTONE_TTL_MS;
        const k = String(kodeTugas).trim();
        this._deletedTripIdsMap.set(k, exp);
        this._deletedTripIdsMap.set(`${k}-RET`, exp);
        if (kodeBalikan) this._deletedTripIdsMap.set(String(kodeBalikan).trim(), exp);
        try {
            if (typeof sessionStorage !== 'undefined') {
                const entries = Array.from(this._deletedTripIdsMap.entries()).slice(-5000);
                this._deletedTripIdsMap = new Map(entries);
                sessionStorage.setItem('jnt_deleted_trip_ids_ttl', JSON.stringify(Object.fromEntries(this._deletedTripIdsMap)));
            }
        } catch (_) { }
    },

    _unmarkTripAsDeleted(kodeTugas) {
        if (!kodeTugas) return;
        this._getDeletedTripIdsSet();
        const k = String(kodeTugas).trim();
        if (this._deletedTripIdsMap.has(k) || this._deletedTripIdsMap.has(`${k}-RET`)) {
            this._deletedTripIdsMap.delete(k);
            this._deletedTripIdsMap.delete(`${k}-RET`);
            try {
                if (typeof sessionStorage !== 'undefined') {
                    sessionStorage.setItem('jnt_deleted_trip_ids_ttl', JSON.stringify(Object.fromEntries(this._deletedTripIdsMap)));
                }
            } catch (_) { }
        }
    },

    isTripDeleted(kodeTugas) {
        if (!kodeTugas) return false;
        return this._getDeletedTripIdsSet().has(String(kodeTugas).trim());
    },

    _purgeTripFromAllLocalCachesImmediate(kodeTugas, kodeBalikan = '') {
        if (!kodeTugas) return;
        const targets = new Set([String(kodeTugas).trim(), `${String(kodeTugas).trim()}-RET`]);
        if (kodeBalikan) targets.add(String(kodeBalikan).trim());

        const tripCols = ['incoming', 'sla_outbound', 'monitoring_4h', 'sla_return', 'sla_roundtrip'];
        this._cachedSubData = this._cachedSubData || {};
        this._lsWriteTimers = this._lsWriteTimers || {};
        this._hostArchTimers = this._hostArchTimers || {};

        tripCols.forEach(col => {
            if (this._lsWriteTimers[col]) {
                clearTimeout(this._lsWriteTimers[col]);
                delete this._lsWriteTimers[col];
            }
            if (this._hostArchTimers[col]) {
                clearTimeout(this._hostArchTimers[col]);
                delete this._hostArchTimers[col];
            }

            // 1. Bersihkan dari _cachedSubData
            if (Array.isArray(this._cachedSubData[col])) {
                this._cachedSubData[col] = this._cachedSubData[col].filter(i => {
                    if (!i) return false;
                    const id = String(i.kodeTugas || i.kodeTugasBalikan || i.id || i._docId || '').trim();
                    const asal = String(i.kodeTugasAsal || '').trim();
                    return !targets.has(id) && !targets.has(asal);
                });
            }

            // 2. Bersihkan dari _sharedListeners (rawFirestoreDocs & lastDocs)
            if (this._sharedListeners && this._sharedListeners[col]) {
                const entry = this._sharedListeners[col];
                if (Array.isArray(entry.rawFirestoreDocs)) {
                    entry.rawFirestoreDocs = entry.rawFirestoreDocs.filter(i => {
                        if (!i) return false;
                        const id = String(i.kodeTugas || i.kodeTugasBalikan || i.id || '').trim();
                        const asal = String(i.kodeTugasAsal || '').trim();
                        return !targets.has(id) && !targets.has(asal);
                    });
                }
                if (Array.isArray(entry.lastDocs)) {
                    entry.lastDocs = entry.lastDocs.filter(i => {
                        if (!i) return false;
                        const id = String(i.kodeTugas || i.kodeTugasBalikan || i.id || '').trim();
                        const asal = String(i.kodeTugasAsal || '').trim();
                        return !targets.has(id) && !targets.has(asal);
                    });
                }
            }

            // 3. Bersihkan dari _hostingArchiveStore
            if (this._hostingArchiveStore && this._hostingArchiveStore[col]) {
                targets.forEach(t => this._hostingArchiveStore[col].delete(t));
            }

            // 4. Bersihkan langsung dari sessionStorage & localStorage secara sinkron agar tidak pernah hidup kembali saat refresh
            const filterParsedList = (rawStr) => {
                if (!rawStr) return null;
                const parsed = JSON.parse(rawStr);
                if (!Array.isArray(parsed)) return null;
                return parsed.filter(i => {
                    if (!i) return false;
                    const id = String(i.kodeTugas || i.kodeTugasBalikan || i.id || i._docId || '').trim();
                    const asal = String(i.kodeTugasAsal || '').trim();
                    return !targets.has(id) && !targets.has(asal);
                });
            };
            try {
                if (typeof sessionStorage !== 'undefined') {
                    const filteredSess = filterParsedList(sessionStorage.getItem('jnt_cache_' + col));
                    if (filteredSess) sessionStorage.setItem('jnt_cache_' + col, JSON.stringify(filteredSess));
                    const filteredHostSess = filterParsedList(sessionStorage.getItem('jnt_host_arch_' + col));
                    if (filteredHostSess) sessionStorage.setItem('jnt_host_arch_' + col, JSON.stringify(filteredHostSess));
                }
            } catch (_) { }
            try {
                if (typeof localStorage !== 'undefined') {
                    localStorage.removeItem('jnt_cache_' + col);
                    localStorage.removeItem('jnt_host_arch_' + col);
                }
            } catch (_) { }
        });
    },

    async deleteTripCascade(kodeTugas, isMasterDelete = true) {
        if (!kodeTugas) return;
        const activeRole = (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_user_role') : '') || '';
        if (this.normalizeRole && this.normalizeRole(activeRole) === 'VENDOR') {
            throw new Error('⚠️ Akses Dibatasi: Akun Role Vendor tidak diizinkan menghapus data perjalanan operasional.');
        }
        console.log(`[GLOBAL CASCADE DELETE] KodeTugas: ${kodeTugas}`);

        // Cari dokumen return terlebih dahulu sebelum cache dibersihkan
        let returnDoc = null;
        try {
            const allReturns = this.getLocalStore('sla_return') || [];
            returnDoc = allReturns.find(r =>
                r.kodeTugasAsal === kodeTugas ||
                r.kodeTugasBalikan === kodeTugas ||
                r.kodeBalikan === kodeTugas ||
                r.id === kodeTugas
            ) || null;
        } catch (e) { }

        const linkedBalikan = (returnDoc && (returnDoc.kodeTugasBalikan || returnDoc.kodeBalikan)) || `${kodeTugas}-RET`;
        const linkedAsal = (returnDoc && returnDoc.kodeTugasAsal) || kodeTugas;

        // 0. LANGKAH PERTAMA (0ms): Catat ke Tombstone _deletedTripIds & bersihkan seluruh cache memori/localStorage/hosting SEBELUM delete Firestore
        // Ini mencegah race-condition di mana onSnapshot salah satu koleksi me-restore kembali trip dari koleksi lain yang belum selesai dihapus!
        this._markTripAsDeleted(kodeTugas, linkedBalikan);
        if (linkedAsal && linkedAsal !== kodeTugas) {
            this._markTripAsDeleted(linkedAsal, linkedBalikan);
        }
        this._purgeTripFromAllLocalCachesImmediate(kodeTugas, linkedBalikan);
        if (linkedAsal && linkedAsal !== kodeTugas) {
            this._purgeTripFromAllLocalCachesImmediate(linkedAsal, linkedBalikan);
        }

        // Batalkan timer auto-archive yang mungkin sedang berjalan agar tidak menulis ulang trip yang sedang dihapus
        if (this._autoArchiveTimer) {
            clearTimeout(this._autoArchiveTimer);
            this._autoArchiveTimer = null;
        }

        // Beritahu seluruh subscriber di halaman saat ini seketika
        ['sla_outbound', 'monitoring_4h', 'incoming', 'sla_return', 'sla_roundtrip'].forEach(col => {
            this.notifyDataMutated({ colName: col, docId: kodeTugas, action: 'delete', confirmed: true });
        });

        // 1. Troubles collection: tutup kendala terkait tanpa membangkitkan trip kembali
        const localTroubles = this.getLocalStore('troubles') || [];
        for (const tr of localTroubles) {
            if (tr.kodeTugas === kodeTugas && tr.status !== 'SUDAH SELESAI') {
                await this.updateIncidentStatus(tr.incidentId || tr.id, 'SUDAH SELESAI', `[CASCADE DELETE] Trip ${kodeTugas} dibatalkan/dihapus`, "Supervisor", false).catch(() => { });
            }
        }

        // 2. Hapus dari semua 5 koleksi Cloud Firestore secara ATOMIK menggunakan WriteBatch (Prioritas 2)
        const batchDeleteOps = [
            { type: 'delete', colName: 'sla_outbound', docId: kodeTugas },
            { type: 'delete', colName: 'monitoring_4h', docId: kodeTugas },
            { type: 'delete', colName: 'sla_return', docId: kodeTugas },
            { type: 'delete', colName: 'sla_roundtrip', docId: kodeTugas },
            { type: 'delete', colName: 'incoming', docId: kodeTugas }
        ];

        if (linkedBalikan && linkedBalikan !== kodeTugas) {
            batchDeleteOps.push({ type: 'delete', colName: 'monitoring_4h', docId: linkedBalikan });
        }
        if (linkedAsal && linkedAsal !== kodeTugas) {
            batchDeleteOps.push({ type: 'delete', colName: 'sla_return', docId: linkedAsal });
            batchDeleteOps.push({ type: 'delete', colName: 'sla_roundtrip', docId: linkedAsal });
        }

        await Promise.all([
            this.commitAtomicBatch(batchDeleteOps),
            this.deleteTripFromHostingArchive(kodeTugas, linkedBalikan).catch(() => { })
        ]);

        // Pastikan sekali lagi cache bersih setelah konfirmasi Server ACK selesai
        this._purgeTripFromAllLocalCachesImmediate(kodeTugas, linkedBalikan);

        await this.logAuditEvent({
            waktu: new Date().toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }),
            operator: sessionStorage.getItem('jnt_active_username') || "Supervisor",
            shiftId: this.getActiveShiftId(),
            modul: "Cascade Delete",
            kodeTugas: kodeTugas,
            aktivitas: `[CASCADE DELETE] Penghapusan Perjalanan Kode Tugas: ${kodeTugas}`
        });
    },

    async deleteSLAOutbound(kodeTugas) {
        return this.deleteTripCascade(kodeTugas, true);
    },

    async deleteSLAReturn(kodeBalikanOrAsal) {
        if (!kodeBalikanOrAsal) return;
        const shiftId = this.getActiveShiftId();
        let targetAsal = kodeBalikanOrAsal;
        let targetBalik = kodeBalikanOrAsal;

        try {
            let retDoc = await this.getDoc('sla_return', kodeBalikanOrAsal);
            if (retDoc) {
                targetAsal = kodeBalikanOrAsal;
                targetBalik = retDoc.kodeTugasBalikan || retDoc.kodeBalikan || '';
            } else {
                const allRet = this.getLocalStore('sla_return') || [];
                const found = allRet.find(r => r.kodeTugasBalikan === kodeBalikanOrAsal || r.kodeBalikan === kodeBalikanOrAsal || r.id === kodeBalikanOrAsal);
                if (found) {
                    targetAsal = found.kodeTugasAsal || found.id;
                    targetBalik = found.kodeTugasBalikan || kodeBalikanOrAsal;
                }
            }

            if (targetBalik) {
                this._markTripAsDeleted(targetBalik);
                this._purgeTripFromAllLocalCachesImmediate(targetBalik);
                await this.deleteDoc('monitoring_4h', targetBalik).catch(() => { });
            }
            if (targetAsal) {
                await this.deleteDoc('sla_return', targetAsal).catch(() => { });
                await this.deleteDoc('sla_roundtrip', targetAsal).catch(() => { });
            }
            await this.deleteTripsBatchFromHostingArchive([[targetAsal, targetBalik]], true).catch(() => { });

            await this.logAuditEvent({
                waktu: new Date().toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }),
                operator: sessionStorage.getItem('jnt_active_username') || "Supervisor",
                shiftId: shiftId,
                modul: "SLA Vendor",
                kodeTugas: targetBalik || targetAsal,
                aktivitas: `Hapus Data Perjalanan Balikan (${targetBalik || targetAsal})`
            });

            window.dispatchEvent(new CustomEvent('jnt_data_updated', {
                detail: { collection: 'sla_return', id: targetAsal }
            }));
            window.dispatchEvent(new CustomEvent('jnt_data_updated', {
                detail: { collection: 'monitoring_4h', id: targetBalik }
            }));
        } catch (err) {
            console.error('deleteSLAReturn error:', err);
            throw err;
        }
    },

    /**
     * ⚡ BULK ATOMIC CASCADE DELETE (SLA Outbound, SLA Balikan & Monitoring 4H)
     * Menghapus puluhan/ratusan Kode Tugas sekaligus dengan Firestore WriteBatch (maks 60 trip/batch)
     * serta membersihkan seluruh cache lokal, tombstone, dan arsip hosting.
     */
    async deleteTripsBatchCascade(kodeList = [], isReturn = false, onProgress = null, options = {}) {
        const cleanCodes = Array.from(new Set(
            (Array.isArray(kodeList) ? kodeList : [])
                .map(k => String(k || '').trim())
                .filter(Boolean)
        ));
        if (cleanCodes.length === 0) return { deletedCount: 0, errorCount: 0, errors: [], failedCodes: [] };

        const activeRole = (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_user_role') : '') || '';
        const normRole = this.normalizeRole ? this.normalizeRole(activeRole) : activeRole.toUpperCase();
        const allowedDeleteRoles = new Set(['DEVELOPER', 'OWNER', 'ADMIN', 'MANAGER', 'ASISTEN_MANAGER', 'SUPERVISOR', 'STAFF_VEHICLE_DISPATCH']);
        if (!allowedDeleteRoles.has(normRole)) {
            throw new Error('⛔ Akses Ditolak: Hanya ADMIN / SUPERVISOR / MANAGEMENT / STAFF DISPATCH yang diizinkan menghapus data perjalanan.');
        }

        if (this._autoArchiveTimer) {
            clearTimeout(this._autoArchiveTimer);
            this._autoArchiveTimer = null;
        }

        const allReturns = this.getLocalStore('sla_return') || [];
        const returnLookup = new Map();
        allReturns.forEach(r => {
            if (!r) return;
            if (r.kodeTugasAsal) returnLookup.set(r.kodeTugasAsal, r);
            if (r.kodeTugasBalikan) returnLookup.set(r.kodeTugasBalikan, r);
            if (r.kodeBalikan) returnLookup.set(r.kodeBalikan, r);
            if (r.id) returnLookup.set(r.id, r);
        });

        // ⚡ QUOTA-SAFE DELETE ENGINE:
        // Kumpulkan daftar docId yang benar-benar eksis di live Cloud Firestore agar kita TIDAK mengirim batch.delete() kosong
        // (mencegah pembengkakan kuota Deletes Spark 20K/hari untuk trip arsip Hosting & koleksi balikan yang tidak ada!)
        const liveDocIdSets = {};
        if (this._sharedListeners) {
            ['sla_outbound', 'monitoring_4h', 'incoming', 'sla_return', 'sla_roundtrip'].forEach(col => {
                const raw = this._sharedListeners[col] && this._sharedListeners[col].rawFirestoreDocs;
                if (Array.isArray(raw)) {
                    const s = new Set();
                    raw.forEach(d => {
                        if (!d) return;
                        if (d.id) s.add(String(d.id).trim());
                        if (d.kodeTugas) s.add(String(d.kodeTugas).trim());
                        if (d.kodeTugasAsal) s.add(String(d.kodeTugasAsal).trim());
                        if (d.kodeTugasBalikan) s.add(String(d.kodeTugasBalikan).trim());
                    });
                    liveDocIdSets[col] = s;
                }
            });
        }
        const isHostingOnlyTrip = (kode) => {
            const hasLiveSla = Boolean(liveDocIdSets.sla_outbound);
            const hasLiveMon = Boolean(liveDocIdSets.monitoring_4h);
            if (!hasLiveSla && !hasLiveMon) return false;
            if (hasLiveSla && liveDocIdSets.sla_outbound.has(kode)) return false;
            if (hasLiveMon && liveDocIdSets.monitoring_4h.has(kode)) return false;
            if (liveDocIdSets.incoming && liveDocIdSets.incoming.has(kode)) return false;
            const inHostSla = this._hostingArchiveStore && this._hostingArchiveStore.sla_outbound instanceof Map && this._hostingArchiveStore.sla_outbound.has(kode);
            const inHostMon = this._hostingArchiveStore && this._hostingArchiveStore.monitoring_4h instanceof Map && this._hostingArchiveStore.monitoring_4h.has(kode);
            return Boolean(inHostSla || inHostMon);
        };
        const shouldDeleteColDoc = (col, docId) => {
            if (!docId) return false;
            if (liveDocIdSets[col]) return liveDocIdSets[col].has(docId);
            return true;
        };

        // ⚡ STABILITY FIX: Perkecil ukuran batch dari 55 trip (~330 ops, rawan timeout 25 detik)
        // menjadi 10 trip (~20-30 ops, selesai 1-2 detik) + timeout 40 detik + retry sub-chunk 5 trip jika jaringan lambat.
        const TRIPS_PER_BATCH = 10;
        let deletedCount = 0;
        let errorCount = 0;
        const errors = [];
        const failedCodes = [];

        const buildOpsForChunk = (subChunk) => {
            const ops = [];
            const pairs = [];
            subChunk.forEach(kode => {
                const retDoc = returnLookup.get(kode) || null;
                if (isReturn) {
                    const targetAsal = (retDoc && (retDoc.kodeTugasAsal || retDoc.id)) || kode;
                    const targetBalik = (retDoc && (retDoc.kodeTugasBalikan || retDoc.kodeBalikan)) || kode;
                    this._markTripAsDeleted(targetBalik);
                    this._purgeTripFromAllLocalCachesImmediate(targetBalik);
                    if (shouldDeleteColDoc('monitoring_4h', targetBalik)) ops.push({ type: 'delete', colName: 'monitoring_4h', docId: targetBalik });
                    if (shouldDeleteColDoc('sla_return', targetAsal)) ops.push({ type: 'delete', colName: 'sla_return', docId: targetAsal });
                    if (shouldDeleteColDoc('sla_roundtrip', targetAsal)) ops.push({ type: 'delete', colName: 'sla_roundtrip', docId: targetAsal });
                    pairs.push([targetAsal, targetBalik]);
                } else {
                    const linkedBalikan = (retDoc && (retDoc.kodeTugasBalikan || retDoc.kodeBalikan)) || `${kode}-RET`;
                    const linkedAsal = (retDoc && retDoc.kodeTugasAsal) || kode;
                    this._markTripAsDeleted(kode, linkedBalikan);
                    if (linkedAsal && linkedAsal !== kode) this._markTripAsDeleted(linkedAsal, linkedBalikan);
                    this._purgeTripFromAllLocalCachesImmediate(kode, linkedBalikan);
                    if (linkedAsal && linkedAsal !== kode) this._purgeTripFromAllLocalCachesImmediate(linkedAsal, linkedBalikan);

                    // Jika trip hanya tersimpan di Arsip Hosting cPanel (0 dokumen di Firestore), lewati Firestore batch.delete (0 kuota Delete!)
                    if (!isHostingOnlyTrip(kode)) {
                        if (shouldDeleteColDoc('sla_outbound', kode)) ops.push({ type: 'delete', colName: 'sla_outbound', docId: kode });
                        if (shouldDeleteColDoc('monitoring_4h', kode)) ops.push({ type: 'delete', colName: 'monitoring_4h', docId: kode });
                        if (shouldDeleteColDoc('incoming', kode)) ops.push({ type: 'delete', colName: 'incoming', docId: kode });
                    }

                    // Hanya kirim delete untuk balikan/roundtrip jika trip memang punya data balikan (menghemat 50% kuota Deletes!)
                    const hasReturnRecord = Boolean(retDoc) || (liveDocIdSets.sla_return && (liveDocIdSets.sla_return.has(kode) || liveDocIdSets.sla_return.has(linkedAsal)));
                    if (hasReturnRecord) {
                        if (shouldDeleteColDoc('sla_return', kode)) ops.push({ type: 'delete', colName: 'sla_return', docId: kode });
                        if (shouldDeleteColDoc('sla_roundtrip', kode)) ops.push({ type: 'delete', colName: 'sla_roundtrip', docId: kode });
                        if (linkedBalikan && linkedBalikan !== kode && shouldDeleteColDoc('monitoring_4h', linkedBalikan)) {
                            ops.push({ type: 'delete', colName: 'monitoring_4h', docId: linkedBalikan });
                        }
                        if (linkedAsal && linkedAsal !== kode) {
                            if (shouldDeleteColDoc('sla_return', linkedAsal)) ops.push({ type: 'delete', colName: 'sla_return', docId: linkedAsal });
                            if (shouldDeleteColDoc('sla_roundtrip', linkedAsal)) ops.push({ type: 'delete', colName: 'sla_roundtrip', docId: linkedAsal });
                        }
                    }
                    pairs.push([kode, linkedBalikan]);
                }
            });
            return { ops, pairs };
        };

        const commitDeleteChunkWithRetry = async (subChunk) => {
            const { ops, pairs } = buildOpsForChunk(subChunk);
            try {
                if (ops.length > 0) {
                    await this.commitAtomicBatch(ops, 40000);
                }
                // ✅ WAJIB AWAIT 1x atomic delete_batch ke trip_archive.php di Hosting cPanel!
                // Mencegah ribuan trip hidup kembali (naik lagi) dari arsip Hosting setelah refresh halaman.
                await this.deleteTripsBatchFromHostingArchive(pairs, isReturn).catch(() => { });
                deletedCount += subChunk.length;
                return;
            } catch (err) {
                const msg = String(err && err.message || err || '');
                const isPermDenied = /permission|akses ditolak|unauthorized/i.test(msg);
                // Jika gagal karena timeout/jaringan & chunk masih > 3 trip, pecah jadi 2 sub-batch kecil dan coba ulang sekali
                if (!isPermDenied && subChunk.length > 3) {
                    const mid = Math.ceil(subChunk.length / 2);
                    await commitDeleteChunkWithRetry(subChunk.slice(0, mid));
                    await commitDeleteChunkWithRetry(subChunk.slice(mid));
                    return;
                }
                errorCount += subChunk.length;
                errors.push(msg);
                failedCodes.push(...subChunk);
            }
        };

        for (let start = 0; start < cleanCodes.length; start += TRIPS_PER_BATCH) {
            const chunk = cleanCodes.slice(start, start + TRIPS_PER_BATCH);
            await commitDeleteChunkWithRetry(chunk);

            if (typeof onProgress === 'function') {
                onProgress({
                    processed: Math.min(start + chunk.length, cleanCodes.length),
                    total: cleanCodes.length,
                    deletedCount,
                    errorCount
                });
            }
        }

        ['sla_outbound', 'monitoring_4h', 'incoming', 'sla_return', 'sla_roundtrip'].forEach(col => {
            this.notifyDataMutated({ colName: col, docId: cleanCodes[0], action: 'delete', confirmed: true });
        });

        if (deletedCount > 0 && !(options && options.skipAuditLog)) {
            const sampleCodes = cleanCodes.slice(0, 5).join(', ') + (cleanCodes.length > 5 ? ` (+${cleanCodes.length - 5} lainnya)` : '');
            await this.logAuditEvent({
                waktu: this.formatStandardDateTime(),
                operator: (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_active_username') : '') || 'Supervisor',
                shiftId: this.getActiveShiftId(),
                modul: isReturn ? 'SLA Balikan (Bulk Delete)' : 'Bulk Delete',
                kodeTugas: cleanCodes.length === 1 ? cleanCodes[0] : `${deletedCount} Kode Tugas`,
                aktivitas: `[BULK DELETE] Menghapus ${deletedCount} perjalanan${isReturn ? ' balikan' : ''}: ${sampleCodes}`
            }).catch(() => { });
        }

        return { deletedCount, errorCount, errors, failedCodes };
    },

    // ----------------------------------------------------
    // GLOBAL MASTER DATA SYNC PROPAGATION (UPDATE SSOT)
    // ----------------------------------------------------
    async updateIncomingTripMaster(kodeTugas, masterData) {
        if (!kodeTugas) return;
        const shiftId = this.getActiveShiftId();

        // 1. Update Master Incoming
        const updatedIncoming = await this.saveDoc('incoming', kodeTugas, { ...masterData, kodeTugas }, true);

        // 2. Cascade master fields to sla_outbound
        const outboundFields = {};
        if (masterData.platNomor) outboundFields.platNomor = masterData.platNomor;
        if (masterData.driver1) outboundFields.driver1 = masterData.driver1;
        if (masterData.trip) outboundFields.trip = masterData.trip;
        if (masterData.namaRute) outboundFields.namaRute = masterData.namaRute;
        if (masterData.vendor) outboundFields.vendor = masterData.vendor;
        if (masterData.jamBerangkat) outboundFields.jamBerangkat = masterData.jamBerangkat;
        if (masterData.targetSLAOutboundHours) outboundFields.targetSLAHours = masterData.targetSLAOutboundHours;
        if (Object.keys(outboundFields).length > 0) {
            await this.saveDoc('sla_outbound', kodeTugas, outboundFields, true);
        }

        // 3. Cascade master fields to monitoring_4h
        const monFields = {};
        if (masterData.platNomor) monFields.platNomor = masterData.platNomor;
        if (masterData.driver1) monFields.driver1 = masterData.driver1;
        if (masterData.trip) monFields.trip = masterData.trip;
        if (masterData.namaRute) monFields.namaRute = masterData.namaRute;
        if (masterData.tlc) monFields.tlc = masterData.tlc;
        if (masterData.vendor) monFields.vendor = masterData.vendor;
        if (Object.keys(monFields).length > 0) {
            await this.saveDoc('monitoring_4h', kodeTugas, monFields, true);
        }

        // 4. Cascade master fields to sla_roundtrip
        const roundtripFields = {};
        if (masterData.trip) roundtripFields.trip = masterData.trip;
        if (masterData.wilayah) roundtripFields.wilayah = masterData.wilayah;
        if (masterData.targetSLARoundtripHours) roundtripFields.targetSLAPP = masterData.targetSLARoundtripHours;
        if (Object.keys(roundtripFields).length > 0) {
            await this.saveDoc('sla_roundtrip', kodeTugas, roundtripFields, true);
        }

        // 5. Cascade master fields to troubles collection
        if (window.db) {
            try {
                const snap = await window.db.collection('troubles').where('kodeTugas', '==', kodeTugas).get();
                snap.forEach(async doc => {
                    const patch = {};
                    if (masterData.platNomor) patch.platNomor = masterData.platNomor;
                    if (masterData.driver1) patch.driver = masterData.driver1;
                    if (masterData.vendor) patch.vendor = masterData.vendor;
                    if (masterData.trip || masterData.namaRute) patch.rute = masterData.trip || masterData.namaRute;
                    if (Object.keys(patch).length > 0) {
                        await window.db.collection('troubles').doc(doc.id).update(patch);
                    }
                });
            } catch (e) {
                console.warn('[CASCADE UPDATE MASTER TROUBLE NOTICE]', e.message);
            }
        }

        await this.logAuditEvent({
            waktu: new Date().toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }),
            operator: sessionStorage.getItem('jnt_active_username') || "Operator",
            shiftId: shiftId,
            modul: "Master SSOT",
            kodeTugas: kodeTugas,
            aktivitas: `Update Master Perjalanan Kode Tugas: ${kodeTugas}`
        });

        return updatedIncoming;
    },

    // ----------------------------------------------------
    // GLOBAL TRIP STATUS ENGINE
    // ----------------------------------------------------
    async updateTripStatus(kodeTugas, status, meta = {}) {
        if (!kodeTugas) return;
        const shiftId = this.getActiveShiftId();

        // Check if this is a return trip (so we don't create ghost entries in incoming / sla_outbound)
        const retList = this.getLocalStore('sla_return') || [];
        const monList = this.getLocalStore('monitoring_4h') || [];
        const retMatch = retList.find(r => (r.kodeTugasBalikan === kodeTugas) || (r.kodeTugas === kodeTugas) || (r.id === kodeTugas));
        const monMatch = monList.find(m => (m.kodeTugas === kodeTugas) || (m.id === kodeTugas));
        const isReturn = Boolean(
            retMatch ||
            (monMatch && (monMatch.tripType === 'RETURN' || monMatch.isBalikan)) ||
            String(kodeTugas).toUpperCase().includes('-RET')
        );

        // Map status for monitoring_4h
        let monStatus = "ON PROGRESS";
        if (status === 'SUDAH SELESAI' || status === 'COMPLETED') monStatus = "COMPLETED";
        else if (status === 'KENDALA' || status === 'TROUBLE') monStatus = "KENDALA";
        else if (status === 'WAITING') monStatus = "WAITING";

        await this.saveDoc('monitoring_4h', kodeTugas, { statusPerjalanan: monStatus }, true);

        const alasanPatch = (meta && meta.alasan) ? { alasan: meta.alasan } : {};

        if (isReturn) {
            const retKey = (retMatch && (retMatch.id || retMatch.kodeTugasAsal)) || kodeTugas;
            let slaRetStatus = "BERJALAN";
            if (status === 'SUDAH SELESAI' || status === 'COMPLETED') slaRetStatus = "ON TIME";
            else if (status === 'KENDALA' || status === 'TROUBLE') slaRetStatus = "KENDALA";
            await this.saveDoc('sla_return', retKey, {
                statusPerjalanan: monStatus,
                statusBalikan: status,
                statusSla: slaRetStatus,
                ...alasanPatch,
                ...meta
            }, true);
        } else {
            // Update incoming master status
            await this.saveDoc('incoming', kodeTugas, { status: status, ...alasanPatch, ...meta }, true);

            // Map status for sla_outbound
            let slaStatus = "BERJALAN";
            if (status === 'SUDAH SELESAI' || status === 'COMPLETED') slaStatus = "ON TIME";
            else if (status === 'KENDALA' || status === 'TROUBLE') slaStatus = "KENDALA";

            await this.saveDoc('sla_outbound', kodeTugas, { statusSla: slaStatus, ...alasanPatch }, true);
        }

        await this.logAuditEvent({
            waktu: new Date().toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }),
            operator: meta.inputBy || sessionStorage.getItem('jnt_active_username') || "Operator",
            shiftId: shiftId,
            modul: "Status Engine",
            kodeTugas: kodeTugas,
            aktivitas: `Perubahan Status Perjalanan ${kodeTugas} menjadi ${status}`
        });
    },

    // ----------------------------------------------------
    // DATA CONSISTENCY VALIDATOR ENGINE
    // ----------------------------------------------------
    async validateTripConsistency(kodeTugas) {
        if (!kodeTugas) return { isConsistent: true, issues: [] };

        const issues = [];
        const incData = await this.getDoc('incoming', kodeTugas);
        const outData = await this.getDoc('sla_outbound', kodeTugas);
        const monData = await this.getDoc('monitoring_4h', kodeTugas);

        if (!incData) issues.push(`Data Incoming Master untuk ${kodeTugas} tidak ditemukan.`);
        if (!outData) issues.push(`Data SLA Outbound untuk ${kodeTugas} tidak ditemukan.`);
        if (!monData) issues.push(`Data Monitoring 4H untuk ${kodeTugas} tidak ditemukan.`);

        if (incData && outData && incData.platNomor !== outData.platNomor) {
            issues.push(`Inkonsistensi Plat Nomor: Incoming (${incData.platNomor}) vs SLA (${outData.platNomor})`);
        }

        return {
            kodeTugas,
            isConsistent: issues.length === 0,
            issues
        };
    },

    // ----------------------------------------------------
    // ⚡ CPANEL HOSTING ARCHIVE & CACHE ENGINE (trip_archive.php & shift_history.php)
    // Menyimpan & menggabungkan (Auto-Merge) seluruh riwayat trip yang sudah COMPLETED / hasil Import Excel
    // serta riwayat Shift Handover dari hosting cPanel agar 100% riwayat tetap tampil di UI dengan 0 Read/Write Firestore.
    // ----------------------------------------------------
    _hostingArchiveStore: {
        incoming: new Map(),
        sla_outbound: new Map(),
        monitoring_4h: new Map(),
        sla_return: new Map(),
        sla_roundtrip: new Map(),
        shifts: new Map(),
        troubles: new Map(),
        master_trips: new Map(),
        master_vendors: new Map(),
        master_fleets: new Map(),
        master_drivers: new Map(),
        master_reasons: new Map()
    },
    _hostingArchiveLoaded: false,
    _hostingEndpointAvailable: null,
    _hostingBatchQueue: [],
    _hostingBatchTimer: null,

    async _getHostingAuthHeaders(isJson = true) {
        const headers = isJson ? { 'Content-Type': 'application/json' } : {};
        if (typeof window !== 'undefined' && window.auth && window.auth.currentUser && !window.auth.currentUser.isAnonymous) {
            try {
                const tok = await window.auth.currentUser.getIdToken();
                if (tok) headers['Authorization'] = `Bearer ${tok}`;
            } catch (_) { }
        }
        return headers;
    },

    _hydrateHostingArchiveFromLocalCache() {
        if (this._didHydrateHostingLocal) return;
        this._didHydrateHostingLocal = true;
        const cols = ['incoming', 'sla_outbound', 'monitoring_4h', 'sla_return', 'sla_roundtrip', 'shifts', 'troubles', 'master_trips', 'master_vendors', 'master_fleets', 'master_drivers', 'master_reasons'];
        cols.forEach(col => {
            // Bersihkan arsip lama yang dulu tersimpan permanen di localStorage agar data selalu fresh dari DB/Hosting
            try {
                if (typeof localStorage !== 'undefined') {
                    localStorage.removeItem('jnt_host_arch_' + col);
                }
            } catch (_) { }
            try {
                if (typeof sessionStorage !== 'undefined') {
                    const raw = sessionStorage.getItem('jnt_host_arch_' + col);
                    if (raw) {
                        const arr = JSON.parse(raw);
                        if (Array.isArray(arr)) {
                            const map = this._hostingArchiveStore[col] || new Map();
                            arr.forEach(doc => {
                                if (!doc) return;
                                const k = doc.kodeTugas || doc.shiftId || doc.incidentId || doc.code || doc.id;
                                if (k) map.set(k, doc);
                            });
                            this._hostingArchiveStore[col] = map;
                        }
                    }
                }
            } catch (_) { }
        });
    },

    _persistHostingArchiveToLocalCache(col) {
        if (typeof sessionStorage === 'undefined' || !this._hostingArchiveStore[col]) return;
        this._hostArchTimers = this._hostArchTimers || {};
        if (this._hostArchTimers[col]) clearTimeout(this._hostArchTimers[col]);
        this._hostArchTimers[col] = setTimeout(() => {
            const writeNow = () => {
                try {
                    const map = this._hostingArchiveStore[col];
                    if (!map) return;
                    const arr = Array.from(map.values());
                    const compact = new Array(arr.length);
                    for (let i = 0; i < arr.length; i++) {
                        const d = arr[i];
                        if (!d || typeof d !== 'object') { compact[i] = d; continue; }
                        const hasPhoto = Boolean(d.fotoSampai || d.fotoBukti || (typeof d.foto === 'string' && d.foto.startsWith('data:image/')));
                        const hasSlots = (col === 'monitoring_4h' && d.slots && typeof d.slots === 'object');
                        if (!hasPhoto && !hasSlots) { compact[i] = d; continue; }
                        const shallow = { ...d };
                        if (shallow.fotoSampai) { shallow.hasFotoSampai = true; shallow.fotoSampai = ''; }
                        if (shallow.fotoBukti) { shallow.fotoBukti = ''; }
                        if (typeof shallow.foto === 'string' && shallow.foto.startsWith('data:image/')) { shallow.hasFoto = true; shallow.foto = ''; }
                        if (hasSlots) {
                            const filled = {};
                            for (const sk in shallow.slots) {
                                if (shallow.slots[sk] !== null && shallow.slots[sk] !== undefined) filled[sk] = shallow.slots[sk];
                            }
                            shallow.slots = filled;
                        }
                        compact[i] = shallow;
                    }
                    sessionStorage.setItem('jnt_host_arch_' + col, JSON.stringify(compact));
                } catch (_) {
                    // Jika melebihi kuota sessionStorage, bersihkan ETag terkait agar fetch berikutnya tidak 304 kosong
                    try {
                        for (let i = sessionStorage.length - 1; i >= 0; i--) {
                            const k = sessionStorage.key(i);
                            if (k && k.startsWith('jnt_etag_trip_archive')) sessionStorage.removeItem(k);
                        }
                    } catch (__) { }
                }
            };
            if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
                window.requestIdleCallback(writeNow, { timeout: 2000 });
            } else {
                writeNow();
            }
        }, 500);
    },

    _DELETED_MISC_KEY: 'jnt_deleted_misc_ids_ttl_v2',

    _getDeletedMiscIdsSet(colName) {
        try {
            if (typeof localStorage !== 'undefined') {
                localStorage.removeItem('jnt_deleted_misc_ids_v1');
            }
            if (typeof sessionStorage === 'undefined') return new Set();
            const raw = sessionStorage.getItem(this._DELETED_MISC_KEY);
            if (!raw) return new Set();
            const parsed = JSON.parse(raw);
            const colMap = (parsed && parsed[colName] && typeof parsed[colName] === 'object') ? parsed[colName] : {};
            const now = Date.now();
            const active = new Set();
            for (const [id, exp] of Object.entries(colMap)) {
                if (id && Number(exp) > now) active.add(String(id).trim());
            }
            return active;
        } catch (_) {
            return new Set();
        }
    },

    _markMiscDocDeleted(colName, docId) {
        if (!colName || !docId || typeof sessionStorage === 'undefined') return;
        try {
            const raw = sessionStorage.getItem(this._DELETED_MISC_KEY);
            const parsed = (raw ? JSON.parse(raw) : {}) || {};
            const colMap = (parsed[colName] && typeof parsed[colName] === 'object') ? parsed[colName] : {};
            const now = Date.now();
            for (const [id, exp] of Object.entries(colMap)) {
                if (Number(exp) <= now) delete colMap[id];
            }
            colMap[String(docId).trim()] = now + this._TOMBSTONE_TTL_MS;
            parsed[colName] = colMap;
            sessionStorage.setItem(this._DELETED_MISC_KEY, JSON.stringify(parsed));
        } catch (_) { }
    },

    _getCanonicalDocKey(colName, doc) {
        if (!doc || typeof doc !== 'object') return '';
        if (colName === 'sla_return') {
            return String(doc.kodeTugasAsal || doc.kodeAsal || doc.id || doc.kodeTugasBalikan || doc.kodeTugas || '').trim();
        }
        if (colName === 'shifts') {
            return String(doc.shiftId || doc.id || '').trim();
        }
        if (colName === 'troubles') {
            return String(doc.incidentId || doc.id || '').trim();
        }
        if (String(colName || '').startsWith('master_')) {
            return String(doc.id || doc.code || doc.platNomor || doc.nama || '').trim();
        }
        return String(doc.kodeTugas || doc.kodeTugasBalikan || doc.id || doc._docId || '').trim();
    },

    /**
     * ⚡ UNIFIED FIRESTORE + CPANEL HOSTING MERGE ENGINE (Tombstone-Protected)
     * Menggabungkan data live Cloud Firestore dengan arsip cPanel Hosting secara akurat:
     * 1. Data live Cloud Firestore SELALU menang jika ID sama (update terbaru tidak pernah tertimpa arsip).
     * 2. Data arsip cPanel Hosting yang belum/tidak ada di Firestore tetap digabungkan agar seluruh menu
     *    (SLA Vendor, Monitoring 4 Jam, Dashboard, Trouble, Shift, Report, Master) 100% sinkron.
     * 3. Dokumen yang sudah dihapus (tombstone) tidak akan pernah hidup kembali sebagai zombie.
     */
    _mergeWithHostingArchive(colName, liveList) {
        this._hydrateHostingArchiveFromLocalCache();
        const rawArr = Array.isArray(liveList) ? liveList : [];
        const isTripCol = ['incoming', 'sla_outbound', 'monitoring_4h', 'sla_return', 'sla_roundtrip'].includes(colName);
        const deletedTripSet = isTripCol ? this._getDeletedTripIdsSet() : null;
        const deletedMiscSet = !isTripCol ? this._getDeletedMiscIdsSet(colName) : null;
        const DEMO_IDS = new Set([
            'DBGX2610020001', 'DBGX2610020002', 'DBGX2610020003',
            'DBGX2610020004', 'DBGX2610020005', 'DBGX2610020006',
            '4234234', 'DBDBDBDB'
        ]);

        const isDeletedDoc = (doc, key) => {
            if (!doc || !key) return true;
            if (isTripCol && DEMO_IDS.has(key)) return true;
            if (doc._pendingDelete) return true;
            if (deletedTripSet && deletedTripSet.size > 0) {
                const k1 = String(doc.kodeTugas || '').trim();
                const k2 = String(doc.kodeTugasBalikan || '').trim();
                const asal = String(doc.kodeTugasAsal || '').trim();
                if (deletedTripSet.has(key) || (k1 && deletedTripSet.has(k1)) || (k2 && deletedTripSet.has(k2)) || (asal && deletedTripSet.has(asal))) {
                    return true;
                }
            }
            if (deletedMiscSet && deletedMiscSet.size > 0) {
                const altId = String(doc.id || doc.incidentId || doc.shiftId || '').trim();
                if (deletedMiscSet.has(key) || (altId && deletedMiscSet.has(altId))) return true;
            }
            return false;
        };

        const mergedMap = new Map();

        // 1. Masukkan arsip cPanel Hosting terlebih dahulu (kecuali yang sudah dihapus)
        const archMap = this._hostingArchiveStore && this._hostingArchiveStore[colName];
        if (archMap instanceof Map && archMap.size > 0) {
            archMap.forEach((doc, mapKey) => {
                if (!doc) return;
                const key = this._getCanonicalDocKey(colName, doc) || String(mapKey || '').trim();
                if (!key || isDeletedDoc(doc, key)) return;
                mergedMap.set(key, { ...doc });
            });
        }

        // 2. Gabungkan dengan data live Cloud Firestore (Prioritas berdasarkan timestamp terbaru; live DB menang saat seri)
        const parseUpdatedMs = (val) => {
            if (!val) return 0;
            if (typeof val === 'number') return val;
            if (typeof val === 'object' && typeof val.seconds === 'number') return val.seconds * 1000;
            const ms = Date.parse(String(val));
            return isNaN(ms) ? 0 : ms;
        };
        rawArr.forEach(doc => {
            if (!doc) return;
            const key = this._getCanonicalDocKey(colName, doc);
            if (!key || isDeletedDoc(doc, key)) return;
            const prevArch = mergedMap.get(key);
            if (prevArch) {
                const archMs = parseUpdatedMs(prevArch.updatedAt);
                const liveMs = parseUpdatedMs(doc.updatedAt);
                const hostingIsNewer = archMs > liveMs && (Boolean(prevArch._pendingFirestoreSync) || (archMs - liveMs) >= 1000);
                if (colName === 'monitoring_4h' && prevArch.slots && doc.slots) {
                    mergedMap.set(
                        key,
                        hostingIsNewer
                            ? { ...doc, ...prevArch, slots: { ...doc.slots, ...prevArch.slots } }
                            : { ...prevArch, ...doc, slots: { ...prevArch.slots, ...doc.slots } }
                    );
                } else {
                    mergedMap.set(key, hostingIsNewer ? { ...doc, ...prevArch } : { ...prevArch, ...doc });
                }
            } else {
                mergedMap.set(key, doc);
            }
        });

        const mergedArr = Array.from(mergedMap.values());
        return this.filterListByActiveVendorScope ? this.filterListByActiveVendorScope(colName, mergedArr) : mergedArr;
    },

    _reemitSharedListenersForCols(colNames = []) {
        if (!this._sharedListeners) return;
        const targets = (Array.isArray(colNames) && colNames.length > 0)
            ? colNames
            : Object.keys(this._sharedListeners);
        targets.forEach(colName => {
            const entry = this._sharedListeners[colName];
            if (!entry) return;
            const baseLive = Array.isArray(entry.rawFirestoreDocs)
                ? entry.rawFirestoreDocs
                : (this.getLocalStore(colName) || []);
            const docs = this._mergeWithHostingArchive(colName, baseLive);
            entry.lastDocs = docs;
            this.saveLocalStore(colName, docs);
            this._cachedSubData = this._cachedSubData || {};
            this._cachedSubData[colName] = docs;
            entry.subscribers.forEach(fn => {
                try { fn(docs); } catch (e) { console.warn(`[HOSTING SYNC EMIT ${colName}] error:`, e); }
            });
        });
        try {
            if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
                window.dispatchEvent(new CustomEvent('jnt_hosting_archive_synced', { detail: { collections: targets } }));
                window.dispatchEvent(new CustomEvent('jnt_notif_source_synced', { detail: { colName: 'hosting_sync' } }));
                window.dispatchEvent(new CustomEvent('jnt_data_updated', { detail: { source: 'hosting_sync', collections: targets } }));
            }
        } catch (_) { }
    },

    _getPageHostingFetchPlan(forceAll = false) {
        if (forceAll || typeof window === 'undefined' || !window.location) {
            return {
                tripCols: ['incoming', 'sla_outbound', 'monitoring_4h', 'sla_return', 'sla_roundtrip'],
                needShifts: true,
                needTroubles: true,
                needMaster: true
            };
        }
        const p = String(window.location.pathname || '').toLowerCase();
        if (p.includes('dashboard')) {
            return { tripCols: ['sla_outbound', 'sla_return'], needShifts: false, needTroubles: false, needMaster: true };
        }
        if (p.includes('sla-vendor')) {
            return { tripCols: ['sla_outbound', 'sla_return', 'sla_roundtrip'], needShifts: false, needTroubles: false, needMaster: true };
        }
        if (p.includes('monitoring')) {
            return { tripCols: ['monitoring_4h', 'sla_outbound', 'sla_return'], needShifts: false, needTroubles: false, needMaster: true };
        }
        if (p.includes('trouble')) {
            return { tripCols: [], needShifts: false, needTroubles: true, needMaster: true };
        }
        if (p.includes('shift-management')) {
            return { tripCols: [], needShifts: true, needTroubles: false, needMaster: true };
        }
        if (p.includes('settings') || p.includes('users') || p.includes('profile')) {
            return { tripCols: [], needShifts: false, needTroubles: false, needMaster: true };
        }
        return {
            tripCols: ['incoming', 'sla_outbound', 'monitoring_4h', 'sla_return', 'sla_roundtrip'],
            needShifts: true,
            needTroubles: true,
            needMaster: true
        };
    },

    async loadHostingArchiveData(force = false) {
        this._hydrateHostingArchiveFromLocalCache();
        if (this._hostingArchiveLoaded && !force) return true;
        if (typeof window === 'undefined' || !window.location || !window.location.protocol.startsWith('http')) {
            return false;
        }
        if (this._hostingArchiveLoadingPromise && !force) {
            return this._hostingArchiveLoadingPromise;
        }

        this._hostingArchiveLoadingPromise = (async () => {
            try {
                let headers = await this._getHostingAuthHeaders(false);
                if (!headers['Authorization'] && typeof window !== 'undefined' && window.auth) {
                    // Tunggu hingga Firebase Auth selesai memulihkan sesi user (maks 3.5 detik)
                    await new Promise((resolve) => {
                        let settled = false;
                        const timer = setTimeout(() => { if (!settled) { settled = true; resolve(); } }, 3500);
                        const unsub = window.auth.onAuthStateChanged((u) => {
                            if (u && !u.isAnonymous && !settled) {
                                settled = true;
                                clearTimeout(timer);
                                if (typeof unsub === 'function') unsub();
                                resolve();
                            }
                        });
                    });
                    headers = await this._getHostingAuthHeaders(false);
                }
                if (!headers['Authorization']) {
                    return false;
                }

                // ⚡ PER-PAGE SMART FETCH + ETAG 304:
                // Hanya tarik koleksi & endpoint PHP yang dibutuhkan halaman aktif (hemat ~80-90% ukuran transfer di domain!)
                const plan = this._getPageHostingFetchPlan(Boolean(force));
                const buildCondHeaders = (etagKey, hasCachedData) => {
                    const h = { ...headers };
                    if (!force && hasCachedData && typeof sessionStorage !== 'undefined') {
                        try {
                            const savedTag = sessionStorage.getItem(etagKey);
                            if (savedTag) h['If-None-Match'] = savedTag;
                        } catch (_) { }
                    }
                    return h;
                };
                const saveEtag = (etagKey, res) => {
                    try {
                        const tag = res && res.headers && res.headers.get('etag');
                        if (tag && typeof sessionStorage !== 'undefined') {
                            sessionStorage.setItem(etagKey, tag);
                        }
                    } catch (_) { }
                };

                const tripColsSorted = plan.tripCols.slice().sort();
                const tripColsParam = tripColsSorted.join(',');
                const tripUrl = tripColsSorted.length > 0
                    ? (tripColsSorted.length === 5 ? 'trip_archive.php' : `trip_archive.php?cols=${encodeURIComponent(tripColsParam)}`)
                    : null;
                const tripEtagKey = `jnt_etag_trip_archive_${tripColsParam}`;
                const hasCachedTrips = tripColsSorted.length > 0 && tripColsSorted.some(c => this._hostingArchiveStore[c] && this._hostingArchiveStore[c].size > 0);
                const hasCachedShifts = Boolean(this._hostingArchiveStore.shifts && this._hostingArchiveStore.shifts.size > 0);
                const hasCachedTroubles = Boolean(this._hostingArchiveStore.troubles && this._hostingArchiveStore.troubles.size > 0);
                const hasCachedMaster = ['master_trips', 'master_vendors', 'master_reasons'].some(c => this._hostingArchiveStore[c] && this._hostingArchiveStore[c].size > 0);

                const [tripRes, shiftRes, troubleRes, masterRes] = await Promise.all([
                    tripUrl ? fetch(tripUrl, { method: 'GET', headers: buildCondHeaders(tripEtagKey, hasCachedTrips) }).catch(() => null) : Promise.resolve(null),
                    plan.needShifts ? fetch('shift_history.php', { method: 'GET', headers: buildCondHeaders('jnt_etag_shift_history', hasCachedShifts) }).catch(() => null) : Promise.resolve(null),
                    plan.needTroubles ? fetch('trouble_archive.php', { method: 'GET', headers: buildCondHeaders('jnt_etag_trouble_archive', hasCachedTroubles) }).catch(() => null) : Promise.resolve(null),
                    plan.needMaster ? fetch('master_data.php', { method: 'GET', headers: buildCondHeaders('jnt_etag_master_data', hasCachedMaster) }).catch(() => null) : Promise.resolve(null)
                ]);

                const updatedColsSet = new Set();
                if (tripRes) {
                    if (tripRes.status === 304) {
                        this._hostingEndpointAvailable = true;
                        this._hostingArchiveLoaded = true;
                    } else if (tripRes.ok && (tripRes.headers.get('content-type') || '').includes('application/json')) {
                        saveEtag(tripEtagKey, tripRes);
                        const data = await tripRes.json();
                        if (data && data.success) {
                            this._hostingEndpointAvailable = true;
                            this._hostingArchiveLoaded = true;
                            tripColsSorted.forEach(col => {
                                if (Array.isArray(data[col])) {
                                    const map = new Map();
                                    data[col].forEach(doc => {
                                        if (!doc) return;
                                        const k = this._getCanonicalDocKey(col, doc);
                                        if (k) map.set(k, doc);
                                    });
                                    this._hostingArchiveStore[col] = map;
                                    this._persistHostingArchiveToLocalCache(col);
                                    updatedColsSet.add(col);
                                }
                            });
                        }
                    }
                }

                if (shiftRes) {
                    if (shiftRes.status === 304) {
                        this._hostingEndpointAvailable = true;
                    } else if (shiftRes.ok && (shiftRes.headers.get('content-type') || '').includes('application/json')) {
                        saveEtag('jnt_etag_shift_history', shiftRes);
                        const sData = await shiftRes.json();
                        if (sData && sData.success && Array.isArray(sData.shifts)) {
                            const sMap = new Map();
                            sData.shifts.forEach(sh => {
                                if (!sh) return;
                                const sid = sh.shiftId || sh.id;
                                if (sid) sMap.set(sid, sh);
                            });
                            this._hostingArchiveStore.shifts = sMap;
                            this._persistHostingArchiveToLocalCache('shifts');
                            updatedColsSet.add('shifts');
                        }
                    }
                }

                if (troubleRes) {
                    if (troubleRes.status === 304) {
                        this._hostingEndpointAvailable = true;
                    } else if (troubleRes.ok && (troubleRes.headers.get('content-type') || '').includes('application/json')) {
                        saveEtag('jnt_etag_trouble_archive', troubleRes);
                        const tData = await troubleRes.json();
                        if (tData && tData.success && Array.isArray(tData.troubles)) {
                            const tMap = new Map();
                            tData.troubles.forEach(tr => {
                                if (!tr) return;
                                const tid = tr.incidentId || tr.id;
                                if (tid) tMap.set(tid, tr);
                            });
                            this._hostingArchiveStore.troubles = tMap;
                            this._persistHostingArchiveToLocalCache('troubles');
                            updatedColsSet.add('troubles');
                        }
                    }
                }

                if (masterRes) {
                    if (masterRes.status === 304) {
                        this._hostingEndpointAvailable = true;
                        if (!tripUrl) this._hostingArchiveLoaded = true;
                    } else if (masterRes.ok && (masterRes.headers.get('content-type') || '').includes('application/json')) {
                        saveEtag('jnt_etag_master_data', masterRes);
                        const mData = await masterRes.json();
                        if (mData && mData.success) {
                            this._hostingEndpointAvailable = true;
                            if (!tripUrl) this._hostingArchiveLoaded = true;
                            ['master_trips', 'master_vendors', 'master_fleets', 'master_drivers', 'master_reasons'].forEach(mCol => {
                                if (Array.isArray(mData[mCol]) && mData[mCol].length > 0) {
                                    const mMap = new Map();
                                    mData[mCol].forEach(doc => {
                                        if (!doc) return;
                                        const mid = doc.id || doc.code || doc.platNomor || doc.nama;
                                        if (mid) mMap.set(mid, doc);
                                    });
                                    this._hostingArchiveStore[mCol] = mMap;
                                    this._persistHostingArchiveToLocalCache(mCol);
                                    updatedColsSet.add(mCol);
                                }
                            });
                        }
                    }
                }

                if (updatedColsSet.size > 0) {
                    this._reemitSharedListenersForCols(Array.from(updatedColsSet));
                }
                return this._hostingArchiveLoaded;
            } catch (err) {
                console.debug('[HOSTING ARCHIVE] load notice:', err.message);
                return false;
            } finally {
                this._hostingArchiveLoadingPromise = null;
            }
        })();

        return this._hostingArchiveLoadingPromise;
    },

    async saveTripsBatchToHostingArchive(bundles = [], deleteFromFirestoreAfterSave = false, options = {}) {
        if (!Array.isArray(bundles) || bundles.length === 0) return false;
        this._hydrateHostingArchiveFromLocalCache();

        const requireServerAck = Boolean(options && options.requireServerAck);
        const commitLocalHostingStore = () => {
            const affectedCols = new Set();
            bundles.forEach(b => {
                if (!b || !b.kodeTugas) return;
                const kode = b.kodeTugas;
                ['incoming', 'sla_outbound', 'monitoring_4h', 'sla_return', 'sla_roundtrip'].forEach(col => {
                    if (b[col] && typeof b[col] === 'object') {
                        const docKey = b[col].kodeTugas || b[col].id || kode;
                        const map = this._hostingArchiveStore[col] || new Map();
                        const prev = map.get(docKey) || {};
                        map.set(docKey, { ...prev, ...b[col], id: docKey, kodeTugas: docKey, _archivedInHosting: true });
                        this._hostingArchiveStore[col] = map;
                        affectedCols.add(col);
                    }
                });
            });

            affectedCols.forEach(col => {
                this._persistHostingArchiveToLocalCache(col);
                const cur = this.getLocalStore(col) || [];
                this.saveLocalStore(col, this._mergeWithHostingArchive(col, cur));
            });
            return Array.from(affectedCols);
        };

        // Untuk mode non-strict (backup latar belakang), update cache segera agar UI 0ms responsif
        let affectedColsArr = [];
        if (!requireServerAck) {
            affectedColsArr = commitLocalHostingStore();
        }

        // 2. Kirim ke trip_archive.php di hosting cPanel dalam chunk @150 trip (aman di bawah batas post_max_size PHP & timeout)
        try {
            if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
                const headers = await this._getHostingAuthHeaders(true);
                const CHUNK_SIZE = 150;
                let allChunksOk = true;
                for (let i = 0; i < bundles.length; i += CHUNK_SIZE) {
                    const chunk = bundles.slice(i, i + CHUNK_SIZE);
                    const bodyStr = JSON.stringify({ action: 'upsert_batch', trips: chunk });
                    let chunkOk = false;
                    for (let attempt = 0; attempt < 2 && !chunkOk; attempt++) {
                        let timerId = null;
                        try {
                            const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
                            if (ctrl) timerId = setTimeout(() => { try { ctrl.abort(); } catch (_) { } }, 25000);
                            const res = await fetch('trip_archive.php', {
                                method: 'POST',
                                headers,
                                body: bodyStr,
                                ...(ctrl ? { signal: ctrl.signal } : {})
                            });
                            if (res && res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
                                const data = await res.json();
                                if (data && data.success) {
                                    this._hostingEndpointAvailable = true;
                                    chunkOk = true;
                                }
                            }
                        } catch (_) {
                            // Retry 1x jika gangguan jaringan sesaat
                        } finally {
                            if (timerId) clearTimeout(timerId);
                        }
                        if (!chunkOk && attempt === 0) {
                            await new Promise(r => setTimeout(r, 400));
                        }
                    }
                    if (!chunkOk) {
                        allChunksOk = false;
                        break;
                    }
                }
                if (allChunksOk && this._hostingEndpointAvailable) {
                    if (requireServerAck) {
                        affectedColsArr = commitLocalHostingStore();
                    }
                    // ⚡ KUOTA OPTIMIZATION: Jika diminta (khusus trip selesai > 14 hari), bersihkan salinan lama di Firestore
                    // HANYA setelah trip_archive.php mengonfirmasi 100% tersimpan di Hosting cPanel,
                    // dan JANGAN memasukkan ke tombstone _deletedTripIds agar tetap tampil penuh dari Arsip Hosting (0 Read Firestore)!
                    if (deleteFromFirestoreAfterSave && window.db) {
                        const role = this.getVerifiedRole ? this.getVerifiedRole() : '';
                        const canPrune = ['DEVELOPER', 'OWNER', 'ADMIN', 'MANAGER', 'ASISTEN_MANAGER', 'SUPERVISOR', 'STAFF_VEHICLE_DISPATCH'].includes(role);
                        if (canPrune) {
                            try {
                                const refsToDelete = [];
                                const seenRefKey = new Set();
                                bundles.forEach(b => {
                                    if (!b || !b.kodeTugas) return;
                                    const kode = String(b.kodeTugas).trim();
                                    ['incoming', 'sla_outbound', 'monitoring_4h', 'sla_return', 'sla_roundtrip'].forEach(col => {
                                        if (b[col] && typeof b[col] === 'object') {
                                            const docKey = String(
                                                col === 'sla_return'
                                                    ? (b[col].id || b[col].kodeTugasAsal || kode)
                                                    : (b[col].id || b[col].kodeTugas || kode)
                                            ).trim();
                                            if (!docKey) return;
                                            const rk = `${col}::${docKey}`;
                                            if (!seenRefKey.has(rk)) {
                                                seenRefKey.add(rk);
                                                refsToDelete.push(window.db.collection(col).doc(docKey));
                                            }
                                        }
                                    });
                                });
                                const BATCH_LIMIT = 400;
                                for (let bi = 0; bi < refsToDelete.length; bi += BATCH_LIMIT) {
                                    const batch = window.db.batch();
                                    refsToDelete.slice(bi, bi + BATCH_LIMIT).forEach(r => batch.delete(r));
                                    await batch.commit();
                                }
                                if (refsToDelete.length > 0) {
                                    console.log(`[HOSTING ARCHIVE] ✅ ${bundles.length} trip selesai (>14 hari) diarsipkan ke Hosting & dibersihkan dari Firestore (${refsToDelete.length} dokumen).`);
                                }
                            } catch (pruneErr) {
                                console.warn('[HOSTING ARCHIVE] Prune Firestore notice (data tetap aman):', pruneErr.message || pruneErr);
                            }
                        }
                    }
                    if (affectedColsArr.length > 0 && typeof this._reemitSharedListenersForCols === 'function') {
                        this._reemitSharedListenersForCols(affectedColsArr);
                    }
                    window.dispatchEvent(new CustomEvent('jnt_data_updated', { detail: { source: 'hosting_archive_save' } }));
                    return true;
                }
            }
        } catch (err) {
            console.debug('[HOSTING ARCHIVE] save batch fallback notice:', err.message);
        }
        return false;
    },

    async deleteTripsBatchFromHostingArchive(pairs = [], isReturnOnly = false) {
        if (!Array.isArray(pairs) || pairs.length === 0) return false;
        this._hydrateHostingArchiveFromLocalCache();
        const targetSet = new Set();
        const monReturnSet = new Set();
        pairs.forEach(pair => {
            if (Array.isArray(pair)) {
                const asalC = String(pair[0] || '').trim();
                const balikC = String(pair[1] || '').trim();
                if (isReturnOnly) {
                    if (asalC) targetSet.add(asalC);
                    if (balikC) {
                        targetSet.add(balikC);
                        monReturnSet.add(balikC);
                    }
                } else {
                    pair.forEach(c => {
                        const clean = String(c || '').trim();
                        if (clean) {
                            targetSet.add(clean);
                            targetSet.add(`${clean}-RET`);
                        }
                    });
                }
            } else {
                const clean = String(pair || '').trim();
                if (clean) {
                    targetSet.add(clean);
                    if (isReturnOnly) monReturnSet.add(clean);
                    else targetSet.add(`${clean}-RET`);
                }
            }
        });
        if (targetSet.size === 0) return false;

        const targetCols = isReturnOnly
            ? ['sla_return', 'sla_roundtrip', 'monitoring_4h']
            : ['incoming', 'sla_outbound', 'monitoring_4h', 'sla_return', 'sla_roundtrip'];

        targetCols.forEach(col => {
            const activeSet = (isReturnOnly && col === 'monitoring_4h') ? monReturnSet : targetSet;
            const map = this._hostingArchiveStore[col];
            if (map instanceof Map && activeSet.size > 0) {
                for (const [mapKey, doc] of Array.from(map.entries())) {
                    const k1 = doc ? String(doc.kodeTugas || '').trim() : '';
                    const k2 = doc ? String(doc.kodeTugasBalikan || '').trim() : '';
                    const asal = doc ? String(doc.kodeTugasAsal || '').trim() : '';
                    const id = doc ? String(doc.id || '').trim() : '';
                    if (activeSet.has(String(mapKey).trim())
                        || (k1 && activeSet.has(k1))
                        || (k2 && activeSet.has(k2))
                        || ((!isReturnOnly || col !== 'monitoring_4h') && asal && activeSet.has(asal))
                        || (id && activeSet.has(id))) {
                        map.delete(mapKey);
                    }
                }
                this._persistHostingArchiveToLocalCache(col);
            }
        });

        try {
            if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
                const headers = await this._getHostingAuthHeaders(true);
                const CHUNK = 200;
                for (let i = 0; i < pairs.length; i += CHUNK) {
                    const slice = pairs.slice(i, i + CHUNK);
                    await fetch('trip_archive.php', {
                        method: 'POST',
                        headers,
                        body: JSON.stringify({ action: 'delete_batch', isReturn: Boolean(isReturnOnly), pairs: slice })
                    });
                }
                return true;
            }
        } catch (err) {
            console.debug('[HOSTING ARCHIVE] delete_batch notice:', err.message);
        }
        return false;
    },

    async deleteTripFromHostingArchive(kodeTugas, kodeTugasBalikan = '') {
        if (!kodeTugas) return;
        this._hydrateHostingArchiveFromLocalCache();
        ['incoming', 'sla_outbound', 'monitoring_4h', 'sla_return', 'sla_roundtrip'].forEach(col => {
            const map = this._hostingArchiveStore[col];
            if (map) {
                map.delete(kodeTugas);
                if (kodeTugasBalikan) map.delete(kodeTugasBalikan);
                map.delete(`${kodeTugas}-RET`);
                this._persistHostingArchiveToLocalCache(col);
            }
        });
        try {
            if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
                const headers = await this._getHostingAuthHeaders(true);
                await fetch('trip_archive.php', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ action: 'delete_trip', kodeTugas, kodeTugasBalikan })
                });
            }
        } catch (_) { }
    },

    async saveShiftToHostingHistory(shiftObj, deleteFromFirestoreAfterSave = false) {
        if (!shiftObj || !(shiftObj.shiftId || shiftObj.id)) return false;
        this._hydrateHostingArchiveFromLocalCache();
        const sid = shiftObj.shiftId || shiftObj.id;
        const sMap = this._hostingArchiveStore.shifts || new Map();
        sMap.set(sid, { ...(sMap.get(sid) || {}), ...shiftObj, id: sid, shiftId: sid, _archivedInHosting: true });
        this._hostingArchiveStore.shifts = sMap;
        this._persistHostingArchiveToLocalCache('shifts');

        try {
            if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
                const headers = await this._getHostingAuthHeaders(true);
                const res = await fetch('shift_history.php', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ shift: shiftObj })
                });
                if (res && res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
                    const data = await res.json();
                    if (data && data.success) {
                        if (deleteFromFirestoreAfterSave && window.db && String(shiftObj.status || '').toUpperCase() === 'COMPLETED') {
                            window.db.collection('shifts').doc(sid).delete().catch(() => { });
                        }
                        this.forceRefreshSub('shifts');
                        return true;
                    }
                }
            }
        } catch (_) { }
        return false;
    },

    async saveTroubleToHostingArchive(incidentObj, deleteFromFirestoreAfterSave = false) {
        if (!incidentObj || !(incidentObj.incidentId || incidentObj.id)) return false;
        this._hydrateHostingArchiveFromLocalCache();
        const iid = incidentObj.incidentId || incidentObj.id;
        const tMap = this._hostingArchiveStore.troubles || new Map();
        tMap.set(iid, { ...(tMap.get(iid) || {}), ...incidentObj, id: iid, incidentId: iid, _archivedInHosting: true });
        this._hostingArchiveStore.troubles = tMap;
        this._persistHostingArchiveToLocalCache('troubles');

        try {
            if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
                const headers = await this._getHostingAuthHeaders(true);
                const res = await fetch('trouble_archive.php', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ incident: incidentObj })
                });
                if (res && res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
                    const data = await res.json();
                    if (data && data.success) {
                        const st = String(incidentObj.status || '').toUpperCase();
                        if (deleteFromFirestoreAfterSave && window.db && (st === 'SUDAH SELESAI' || st === 'RESOLVED' || st === 'SELESAI')) {
                            window.db.collection('troubles').doc(iid).delete().catch(() => { });
                        }
                        this.forceRefreshSub('troubles');
                        return true;
                    }
                }
            }
        } catch (_) { }
        return false;
    },

    async saveMasterDataToHosting(colName, docId, docData, isDelete = false) {
        if (!colName || !docId) return false;
        this._hydrateHostingArchiveFromLocalCache();
        const mMap = this._hostingArchiveStore[colName] || new Map();
        if (isDelete) {
            mMap.delete(docId);
        } else {
            mMap.set(docId, { ...(mMap.get(docId) || {}), ...docData, id: docId });
        }
        this._hostingArchiveStore[colName] = mMap;
        this._persistHostingArchiveToLocalCache(colName);
        this.saveLocalStore(colName, Array.from(mMap.values()));

        try {
            if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
                const headers = await this._getHostingAuthHeaders(true);
                const res = await fetch('master_data.php', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify(isDelete
                        ? { action: 'delete', collection: colName, docId }
                        : { action: 'upsert', collection: colName, docId, data: docData }
                    )
                });
                if (res && res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
                    const data = await res.json();
                    if (data && data.success) {
                        this.notifyDataMutated({ colName, docId, action: isDelete ? 'delete' : 'save' });
                        return true;
                    }
                }
            }
        } catch (_) { }
        return false;
    },

    /**
     * ⚡ ONE-WAY CPANEL BACKUP ENGINE (Prioritas 1 — Strict Firestore SSOT)
     * Hanya mencadangkan (backup) trip yang berstatus COMPLETED dari Cloud Firestore ke trip_archive.php di cPanel.
     * TIDAK PERNAH mengunggah ulang (Self-Heal) arsip lama ke Cloud Firestore dan TIDAK PERNAH menghapus data dari Firestore.
     */
    async syncExistingCompletedTripsToHosting(force = false) {
        if (!force && this._didAutoSyncCompletedToHosting) return;
        this._didAutoSyncCompletedToHosting = true;

        try {
            if (!window.location || !window.location.protocol.startsWith('http')) return;
            const nowMs = Date.now();
            const deletedSet = this._getDeletedTripIdsSet();
            const incEntry = this._sharedListeners && this._sharedListeners['incoming'];
            const slaEntry = this._sharedListeners && this._sharedListeners['sla_outbound'];
            const monEntry = this._sharedListeners && this._sharedListeners['monitoring_4h'];
            const retEntry = this._sharedListeners && this._sharedListeners['sla_return'];
            const rtEntry = this._sharedListeners && this._sharedListeners['sla_roundtrip'];

            const rawInc = (incEntry && incEntry.rawFirestoreDocs) || this.getLocalStore('incoming') || [];
            const rawSla = (slaEntry && slaEntry.rawFirestoreDocs) || this.getLocalStore('sla_outbound') || [];
            const rawMon = (monEntry && monEntry.rawFirestoreDocs) || this.getLocalStore('monitoring_4h') || [];
            const rawRet = (retEntry && retEntry.rawFirestoreDocs) || this.getLocalStore('sla_return') || [];
            const rawRt = (rtEntry && rtEntry.rawFirestoreDocs) || this.getLocalStore('sla_roundtrip') || [];

            if (rawInc.length === 0 && rawSla.length === 0 && rawMon.length === 0 && rawRet.length === 0) return;

            const incFsMap = new Map(rawInc.map(d => [d.kodeTugas || d.id, d]));
            const slaFsMap = new Map(rawSla.map(d => [d.kodeTugas || d.id, d]));
            const monFsMap = new Map(rawMon.map(d => [d.kodeTugas || d.id, d]));
            const retFsMap = new Map(rawRet.map(d => [d.kodeTugasAsal || d.id || d.kodeTugasBalikan || d.kodeTugas, d]));
            const rtFsMap = new Map(rawRt.map(d => [d.kodeTugas || d.id, d]));

            const mergedFirestoreMap = new Map();
            const DEMO_IDS = new Set([
                'DBGX2610020001', 'DBGX2610020002', 'DBGX2610020003',
                'DBGX2610020004', 'DBGX2610020005', 'DBGX2610020006',
                '4234234', 'DBDBDBDB'
            ]);

            // Gabungkan Outbound
            [...rawInc, ...rawSla, ...rawMon].forEach(item => {
                if (!item) return;
                const k = String(item.kodeTugas || item.id || '').trim();
                if (!k || DEMO_IDS.has(k) || deletedSet.has(k)) return;
                if (item.tripType === 'RETURN' || item.isBalikan || k.toUpperCase().includes('-RET')) return;
                const prev = mergedFirestoreMap.get(k) || {};
                mergedFirestoreMap.set(k, {
                    ...prev,
                    ...item,
                    slots: { ...(prev.slots || {}), ...(item.slots || {}) }
                });
            });

            const ARCHIVE_PRUNE_AGE_MS = 14 * 24 * 60 * 60 * 1000; // 14 hari
            const parseAgeMs = (obj) => {
                if (!obj) return 0;
                const candidates = [obj.jamSampaiJKT999, obj.jamSampaiAktual, obj.jamBerangkat, obj.updatedAt, obj.createdAt];
                for (const c of candidates) {
                    if (!c) continue;
                    const dt = (typeof this.parseStandardDate === 'function') ? this.parseStandardDate(c) : new Date(c);
                    if (dt && !isNaN(dt.getTime())) {
                        return Math.max(0, nowMs - dt.getTime());
                    }
                }
                return 0;
            };

            const recentCompletedBundles = [];
            const oldCompletedBundles = [];

            for (const [k, unified] of mergedFirestoreMap.entries()) {
                if (deletedSet.has(k)) continue;
                const arrStr = String(unified.jamSampaiAktual || '').trim();
                const hasValidArr = Boolean(arrStr && !/^(kosong|belum|nihil|onroad|on\s*road|-|—|null|undefined|n\/a)$/i.test(arrStr));
                const stUpper = String(unified.statusPerjalanan || unified.statusSla || unified.status || '').toUpperCase();
                const isDone = hasValidArr || stUpper === 'COMPLETED' || stUpper === 'SUDAH SELESAI' || stUpper === 'ON TIME' || stUpper === 'LATE';

                if (isDone) {
                    const bundle = {
                        kodeTugas: k,
                        incoming: incFsMap.get(k) || unified,
                        sla_outbound: slaFsMap.get(k) || unified,
                        monitoring_4h: monFsMap.get(k) || unified
                    };
                    if (retFsMap.has(k)) bundle.sla_return = retFsMap.get(k);
                    if (rtFsMap.has(k)) bundle.sla_roundtrip = rtFsMap.get(k);

                    // Hanya prune dari Firestore jika sudah selesai > 14 hari DAN belum ada balikan yang masih aktif berjalan
                    const retDoc = retFsMap.get(k);
                    const hasActiveReturn = retDoc && !(
                        (retDoc.jamSampaiJKT999 && retDoc.jamSampaiJKT999 !== '-') ||
                        (retDoc.jamSampaiAktual && retDoc.jamSampaiAktual !== '-') ||
                        String(retDoc.statusBalikan || '').toUpperCase() === 'SUDAH SELESAI' ||
                        String(retDoc.statusPerjalanan || '').toUpperCase() === 'COMPLETED'
                    );
                    const isLiveInFirestore = !unified._archivedInHosting && (slaFsMap.has(k) || incFsMap.has(k) || monFsMap.has(k));
                    if (isLiveInFirestore && !hasActiveReturn && parseAgeMs(unified) > ARCHIVE_PRUNE_AGE_MS) {
                        oldCompletedBundles.push(bundle);
                    } else {
                        recentCompletedBundles.push(bundle);
                    }
                }
            }

            // Sertakan juga data Balikan (sla_return) & Monitoring Balikan yang sudah selesai
            rawRet.forEach(r => {
                if (!r) return;
                const asalK = String(r.kodeTugasAsal || r.id || r.kodeTugasBalikan || r.kodeTugas || '').trim();
                const retK = String(r.kodeTugasBalikan || r.kodeBalikan || r.kodeTugas || '').trim();
                if (!asalK || deletedSet.has(asalK) || (retK && deletedSet.has(retK))) return;
                const rawArr = String(r.jamSampaiJKT999 || r.jamSampaiAktual || '').trim();
                const isDoneRet = Boolean(rawArr && rawArr !== '-') || String(r.statusBalikan || '').toUpperCase() === 'SUDAH SELESAI' || String(r.statusPerjalanan || '').toUpperCase() === 'COMPLETED';
                if (isDoneRet) {
                    const retBundle = { kodeTugas: asalK, sla_return: r };
                    if (retK && monFsMap.has(retK)) retBundle.monitoring_4h = monFsMap.get(retK);
                    if (rtFsMap.has(asalK)) retBundle.sla_roundtrip = rtFsMap.get(asalK);
                    if (!r._archivedInHosting && parseAgeMs(r) > ARCHIVE_PRUNE_AGE_MS) {
                        oldCompletedBundles.push(retBundle);
                    } else {
                        recentCompletedBundles.push(retBundle);
                    }
                }
            });

            if (recentCompletedBundles.length > 0) {
                await this.saveTripsBatchToHostingArchive(recentCompletedBundles, false);
            }
            if (oldCompletedBundles.length > 0) {
                let canPruneNow = true;
                try {
                    const lastPruneTs = Number(localStorage.getItem('jnt_last_archive_prune_ts') || 0);
                    if (!force && lastPruneTs > 0 && (nowMs - lastPruneTs) < 30 * 60 * 1000) {
                        canPruneNow = false;
                    }
                } catch (_) { }
                const savedOld = await this.saveTripsBatchToHostingArchive(oldCompletedBundles, canPruneNow);
                if (savedOld && canPruneNow) {
                    try { localStorage.setItem('jnt_last_archive_prune_ts', String(nowMs)); } catch (_) { }
                }
            }
        } catch (err) {
            console.debug('[HOSTING ARCHIVE] backup notice:', err.message);
        }
    },

    /**
     * 🔄 FULL DATABASE (FIRESTORE) ↔ HOSTING (CPANEL JSON) SYNCHRONIZATION ENGINE
     * Menyamakan 100% seluruh koleksi antara Cloud Firestore & Hosting cPanel
     * untuk SLA Vendor (Berangkat, Balikan, Roundtrip), Monitoring 4 Jam, Dashboard,
     * Trouble & Laka, Shift Management, Report & Export, dan Master Data.
     */
    async syncDatabaseAndHostingFull(onProgress = null) {
        const report = {
            ok: false,
            syncedAt: this.formatStandardDateTime ? this.formatStandardDateTime() : new Date().toISOString(),
            hostingAvailable: false,
            firestoreCounts: {},
            hostingCounts: {},
            unifiedCounts: {},
            pushedToHosting: { trips: 0, troubles: 0, shifts: 0, master: 0 },
            errors: []
        };
        const emitStep = (msg) => {
            try { if (typeof onProgress === 'function') onProgress(msg); } catch (_) { }
        };

        try {
            emitStep('1/4 Memuat arsip data terbaru dari Hosting cPanel...');
            const hostLoaded = await this.loadHostingArchiveData(true);
            report.hostingAvailable = Boolean(hostLoaded || this._hostingEndpointAvailable);

            const tripCols = ['incoming', 'sla_outbound', 'monitoring_4h', 'sla_return', 'sla_roundtrip'];
            const masterCols = ['master_trips', 'master_vendors', 'master_fleets', 'master_drivers', 'master_reasons'];
            const allCols = [...tripCols, 'troubles', 'shifts', ...masterCols];

            emitStep('2/4 Mengambil data live dari Cloud Firestore...');
            const fsData = {};
            const activeRole = this.getVerifiedRole ? this.getVerifiedRole() : '';
            for (const col of allCols) {
                if (activeRole === 'VENDOR' && ['shifts'].includes(col)) {
                    fsData[col] = [];
                    report.firestoreCounts[col] = 0;
                    continue;
                }
                let docs = [];
                if (window.db) {
                    try {
                        const qRef = this._buildCollectionQuery(col) || window.db.collection(col);
                        const snap = await qRef.get();
                        docs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
                    } catch (err) {
                        report.errors.push(`${col}: ${err.message}`);
                        docs = this.getLocalStore(col) || [];
                    }
                } else {
                    docs = this.getLocalStore(col) || [];
                }
                fsData[col] = docs;
                report.firestoreCounts[col] = docs.length;
                const archMap = this._hostingArchiveStore && this._hostingArchiveStore[col];
                report.hostingCounts[col] = archMap instanceof Map ? archMap.size : 0;
            }

            // 3. Sinkronkan seluruh data live Firestore ke Hosting cPanel JSON agar hosting 100% sesuai database
            emitStep('3/4 Menyelaraskan data Firestore ke arsip Hosting cPanel...');
            const isHttp = typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http');
            if (isHttp) {
                const headers = await this._getHostingAuthHeaders(true);
                if (headers['Authorization']) {
                    // 3a. Trips (incoming, sla_outbound, monitoring_4h, sla_return, sla_roundtrip)
                    const tripPayload = { action: 'upsert_batch' };
                    let tripPushTotal = 0;
                    tripCols.forEach(col => {
                        if (Array.isArray(fsData[col]) && fsData[col].length > 0) {
                            tripPayload[col] = fsData[col];
                            tripPushTotal += fsData[col].length;
                        }
                    });
                    if (tripPushTotal > 0) {
                        try {
                            const rTrip = await fetch('trip_archive.php', { method: 'POST', headers, body: JSON.stringify(tripPayload) });
                            if (rTrip && rTrip.ok) {
                                report.hostingAvailable = true;
                                report.pushedToHosting.trips = tripPushTotal;
                            }
                        } catch (e) { report.errors.push('trip_archive.php: ' + e.message); }
                    }

                    // 3b. Troubles
                    if (Array.isArray(fsData.troubles) && fsData.troubles.length > 0) {
                        try {
                            const rTrb = await fetch('trouble_archive.php', {
                                method: 'POST', headers,
                                body: JSON.stringify({ action: 'upsert', troubles: fsData.troubles })
                            });
                            if (rTrb && rTrb.ok) report.pushedToHosting.troubles = fsData.troubles.length;
                        } catch (e) { report.errors.push('trouble_archive.php: ' + e.message); }
                    }

                    // 3c. Shifts
                    if (Array.isArray(fsData.shifts) && fsData.shifts.length > 0) {
                        try {
                            const rSh = await fetch('shift_history.php', {
                                method: 'POST', headers,
                                body: JSON.stringify({ shifts: fsData.shifts })
                            });
                            if (rSh && rSh.ok) report.pushedToHosting.shifts = fsData.shifts.length;
                        } catch (e) { report.errors.push('shift_history.php: ' + e.message); }
                    }

                    // 3d. Master Data (5 koleksi)
                    const masterPayload = { action: 'upsert' };
                    let masterPushTotal = 0;
                    masterCols.forEach(mCol => {
                        if (Array.isArray(fsData[mCol]) && fsData[mCol].length > 0) {
                            masterPayload[mCol] = fsData[mCol];
                            masterPushTotal += fsData[mCol].length;
                        }
                    });
                    if (masterPushTotal > 0) {
                        try {
                            const rMas = await fetch('master_data.php', { method: 'POST', headers, body: JSON.stringify(masterPayload) });
                            if (rMas && rMas.ok) report.pushedToHosting.master = masterPushTotal;
                        } catch (e) { report.errors.push('master_data.php: ' + e.message); }
                    }
                }
            }

            // 4. Gabungkan hasil akhir & refresh seluruh cache lokal + subscriber di semua menu
            emitStep('4/4 Memperbarui tampilan & cache seluruh menu...');
            for (const col of allCols) {
                const entry = this._sharedListeners && this._sharedListeners[col];
                if (entry) entry.rawFirestoreDocs = fsData[col];
                const unified = this._mergeWithHostingArchive(col, fsData[col]);
                report.unifiedCounts[col] = unified.length;
                this.saveLocalStore(col, unified);
                this._cachedSubData = this._cachedSubData || {};
                this._cachedSubData[col] = unified;
                if (entry) {
                    entry.lastDocs = unified;
                    entry.subscribers.forEach(fn => { try { fn(unified); } catch (_) { } });
                }
            }

            // Sync ulang estimasi SLA rute dari cloud
            if (typeof this.syncRouteSLAOverridesFromCloud === 'function') {
                await this.syncRouteSLAOverridesFromCloud(true).catch(() => { });
            }

            try {
                if (typeof localStorage !== 'undefined') {
                    localStorage.setItem('jnt_last_full_sync_report', JSON.stringify(report));
                }
                if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
                    window.dispatchEvent(new CustomEvent('jnt_hosting_archive_synced', { detail: report }));
                    window.dispatchEvent(new CustomEvent('jnt_notif_source_synced', { detail: { colName: 'full_sync' } }));
                    window.dispatchEvent(new CustomEvent('jnt_data_updated', { detail: { source: 'full_sync', collections: allCols } }));
                }
            } catch (_) { }

            report.ok = true;
            return report;
        } catch (err) {
            report.errors.push(err.message || String(err));
            return report;
        }
    },

    /**
     * ⚡ SINGLETON COLLECTION SNAPSHOT MULTIPLEXER (Prioritas 1 & 3 — 100% Cloud Firestore SSOT)
     * Menjamin setiap koleksi (termasuk 5 koleksi Master Data) menggunakan onSnapshot Cloud Firestore sebagai sumber utama.
     * Ketika snapshot diterima dari server Firestore, cache lokal (RAM & localStorage) langsung diganti 100% dengan data server.
     */
    _getCollectionQuerySignature(colName) {
        const vendorScopedCols = new Set([
            'incoming',
            'sla_outbound',
            'monitoring_4h',
            'sla_return',
            'sla_roundtrip',
            'troubles',
            'master_fleets'
        ]);
        const role = this.getVerifiedRole ? this.getVerifiedRole() : '';
        if (role === 'VENDOR' && vendorScopedCols.has(colName)) {
            const scope = this.getActiveVendorScope ? this.getActiveVendorScope() : null;
            if (scope && scope.fullName) {
                return `VENDOR:${scope.fullName}`;
            }
        }
        return `ALL:${role === 'VENDOR' ? 'VENDOR_UNSCOPED' : 'INTERNAL'}`;
    },

    _buildCollectionQuery(colName) {
        if (!window.db) return null;
        const baseCol = window.db.collection(colName);
        const vendorScopedCols = new Set([
            'incoming',
            'sla_outbound',
            'monitoring_4h',
            'sla_return',
            'sla_roundtrip',
            'troubles',
            'master_fleets'
        ]);
        const role = this.getVerifiedRole ? this.getVerifiedRole() : '';
        if (role === 'VENDOR' && vendorScopedCols.has(colName)) {
            const scope = this.getActiveVendorScope ? this.getActiveVendorScope() : null;
            if (scope && scope.fullName && typeof baseCol.where === 'function') {
                return baseCol.where('vendor', '==', scope.fullName);
            }
        }
        return baseCol;
    },

    refreshVendorScopedListeners() {
        if (!this._sharedListeners) return;
        Object.keys(this._sharedListeners).forEach(colName => {
            const entry = this._sharedListeners[colName];
            if (!entry || typeof entry.restart !== 'function') return;
            const nextSig = this._getCollectionQuerySignature(colName);
            // ⚡ KUOTA OPTIMIZATION: Jangan restart listener onSnapshot jika filter vendor sudah sama persis!
            if (entry.querySignature && entry.querySignature === nextSig) return;
            entry.restart();
        });
    },

    _attachSharedSnapshot(colName, onDocs, onError) {
        this._sharedListeners = this._sharedListeners || {};
        // Otomatis muat arsip Hosting cPanel 1x di latar belakang (0 Firestore Read) agar data Hosting + DB langsung sinkron di setiap menu
        if (!this._didTriggerAutoHostingLoad && typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
            this._didTriggerAutoHostingLoad = true;
            setTimeout(() => {
                this.loadHostingArchiveData(false).catch(() => { });
            }, 350);
        }
        let entry = this._sharedListeners[colName];

        if (!entry) {
            entry = {
                subscribers: new Set(),
                errorHandlers: new Set(),
                rawFirestoreDocs: null,
                lastDocs: null,
                unsubFirestore: null,
                authUnsub: null,
                querySignature: null,
                restart: null
            };
            this._sharedListeners[colName] = entry;

            const startFirestoreSub = () => {
                if (!window.db) return;
                if (typeof entry.unsubFirestore === 'function') {
                    entry.unsubFirestore();
                    entry.unsubFirestore = null;
                }
                entry.querySignature = this._getCollectionQuerySignature(colName);
                // Role VENDOR tidak diizinkan membaca koleksi shifts, users, atau audit_logs di Firestore Rules
                const activeRole = this.getVerifiedRole ? this.getVerifiedRole() : '';
                if (activeRole === 'VENDOR' && ['shifts', 'users', 'audit_logs'].includes(colName)) {
                    entry.rawFirestoreDocs = [];
                    entry.lastDocs = [];
                    entry.subscribers.forEach(fn => { try { fn([]); } catch (_) { } });
                    return;
                }
                try {
                    const queryRef = this._buildCollectionQuery(colName) || window.db.collection(colName);
                    entry.unsubFirestore = queryRef.onSnapshot(snap => {
                        const rawDocs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
                        entry.rawFirestoreDocs = rawDocs;
                        // Filter hanya untuk membuang ID yang sedang dihapus / demo, TANPA menyuntikkan arsip lama
                        const docs = this._mergeWithHostingArchive(colName, rawDocs);
                        entry.lastDocs = docs;
                        // Replace cache lokal 100% dengan snapshot resmi dari server Firestore
                        this.saveLocalStore(colName, docs);
                        this._cachedSubData = this._cachedSubData || {};
                        this._cachedSubData[colName] = docs;
                        entry.subscribers.forEach(fn => {
                            try { fn(docs); } catch (e) { console.warn(`[SHARED SUB ${colName}] subscriber error:`, e); }
                        });
                        // Sinkronkan snapshot notifikasi secara pasif (0 tambahan Firestore Read!) bila koleksi terkait baru saja dimuat halaman aktif
                        if (['troubles', 'monitoring_4h', 'sla_outbound', 'sla_return'].includes(colName)) {
                            try {
                                if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
                                    window.dispatchEvent(new CustomEvent('jnt_notif_source_synced', { detail: { colName } }));
                                }
                            } catch (_) { }
                        }
                        // Backup otomatis ke cPanel (Firestore -> cPanel JSON) di latar belakang untuk Outbound & Balikan
                        if (['incoming', 'sla_outbound', 'monitoring_4h', 'sla_return'].includes(colName) && rawDocs.length > 0) {
                            if (this._autoArchiveTimer) clearTimeout(this._autoArchiveTimer);
                            this._autoArchiveTimer = setTimeout(() => {
                                this.syncExistingCompletedTripsToHosting();
                            }, 3500);
                        }
                    }, err => {
                        console.warn(`[FIRESTORE] snapshot notice [${colName}]: ${err.message}`);
                        entry.errorHandlers.forEach(efn => {
                            try { efn(err); } catch (_) { }
                        });
                        if (window.auth && (err.code === 'permission-denied' || (err.message && err.message.includes('permission')))) {
                            if (!entry.authUnsub) {
                                entry.authUnsub = window.auth.onAuthStateChanged(u => {
                                    if (u && !u.isAnonymous) {
                                        if (typeof entry.authUnsub === 'function') { entry.authUnsub(); entry.authUnsub = null; }
                                        startFirestoreSub();
                                    }
                                });
                            }
                        }
                    });
                } catch (e) {
                    console.warn(`[SHARED SUB ${colName}] attach error:`, e);
                }
            };

            entry.restart = startFirestoreSub;

            // ⚡ KUOTA OPTIMIZATION (Anti-Double-Attach):
            // Jangan pasang onSnapshot 2x saat halaman baru dimuat! Jika Firebase Auth sedang memulihkan sesi,
            // tunggu onAuthStateChanged selesai SEKALI baru pasang 1 listener resmi (fallback 2.5 detik jika offline).
            if (window.auth && !window.auth.currentUser) {
                let startedOnce = false;
                const safeStartOnce = () => {
                    if (startedOnce) return;
                    startedOnce = true;
                    if (typeof entry.authUnsub === 'function') {
                        try { entry.authUnsub(); } catch (_) { }
                        entry.authUnsub = null;
                    }
                    startFirestoreSub();
                };
                entry.authUnsub = window.auth.onAuthStateChanged(u => {
                    if (u && !u.isAnonymous) {
                        safeStartOnce();
                    }
                });
                setTimeout(safeStartOnce, 2500);
            } else {
                startFirestoreSub();
            }
        }

        // Bersihkan semua listener aktif saat halaman ditinggalkan agar tidak menumpuk zombie listeners di Firestore
        if (!this._unloadCleanupBound && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            this._unloadCleanupBound = true;
            const cleanupAllListeners = () => {
                if (!this._sharedListeners) return;
                Object.values(this._sharedListeners).forEach(ent => {
                    if (ent && typeof ent.unsubFirestore === 'function') {
                        try { ent.unsubFirestore(); } catch (_) { }
                        ent.unsubFirestore = null;
                    }
                    if (ent && typeof ent.authUnsub === 'function') {
                        try { ent.authUnsub(); } catch (_) { }
                        ent.authUnsub = null;
                    }
                });
            };
            window.addEventListener('pagehide', cleanupAllListeners);
            window.addEventListener('beforeunload', cleanupAllListeners);
        }

        entry.subscribers.add(onDocs);
        if (typeof onError === 'function') entry.errorHandlers.add(onError);

        // Jika snapshot sudah tersedia di memori dari listener aktif, kirim langsung tanpa query ulang ke Firestore!
        if (entry.lastDocs !== null) {
            try { onDocs(entry.lastDocs); } catch (_) { }
        }

        return () => {
            entry.subscribers.delete(onDocs);
            if (typeof onError === 'function') entry.errorHandlers.delete(onError);
            if (entry.subscribers.size === 0 && typeof entry.unsubFirestore === 'function') {
                try { entry.unsubFirestore(); } catch (_) { }
                entry.unsubFirestore = null;
                delete this._sharedListeners[colName];
            }
        };
    },

    createSub(colName, callback) {
        let isCloudInitialized = false;
        let lastEmittedJson = '';

        // Simpan referensi emit agar bisa di-force dari luar (misal: setelah submit form)
        let _emitRef = null;

        this._cachedSubData = this._cachedSubData || {};

        const emit = (cloudList = null) => {
            const map = new Map();

            if (cloudList !== null) {
                isCloudInitialized = true;
                this._cachedSubData[colName] = cloudList;

                // 1. Preserve only local items that are still PENDING sync to cloud
                const localList = this.getLocalStore(colName) || [];
                localList.forEach(i => {
                    if (i && (i.syncStatus === 'PENDING' || i._syncStatus === 'PENDING')) {
                        const key = colName === 'users'
                            ? String(i.username || i.id || i._docId || '').toLowerCase().trim()
                            : (i.kodeTugas || i.id || i._docId);
                        if (key) map.set(key, i);
                    }
                });

                // 2. Merge Cloud list as Single Source of Truth
                cloudList.forEach(i => {
                    if (!i) return;
                    const key = colName === 'users'
                        ? String(i.username || i.id || i._docId || '').toLowerCase().trim()
                        : (i.kodeTugas || i.id || i._docId);
                    if (key) {
                        const existing = map.get(key) || {};
                        map.set(key, { ...existing, ...i });
                    }
                });

                this.saveLocalStore(colName, Array.from(map.values()));
            } else if (isCloudInitialized && this._cachedSubData && this._cachedSubData[colName]) {
                this._cachedSubData[colName].forEach(i => {
                    const key = i.kodeTugas || i.id || i._docId;
                    if (key) map.set(key, i);
                });
            } else {
                const localList = this.getLocalStore(colName);
                localList.forEach(i => {
                    const key = i.kodeTugas || i.id || i._docId;
                    if (key) map.set(key, i);
                });
            }

            let resultList = Array.from(map.values());
            if (colName === 'monitoring_4h') {
                resultList = resultList.map(item => this.normalizeMonitoringSlots(item));
            }
            // Terapkan isolasi data otomatis jika akun yang login ber-role VENDOR
            resultList = this.filterListByActiveVendorScope(colName, resultList);

            // Anti-flicker: Only invoke callback if list content has changed
            const newJson = JSON.stringify(resultList);
            if (newJson === lastEmittedJson) return;
            lastEmittedJson = newJson;

            callback(resultList);
        };

        _emitRef = emit;

        // Simpan di registry global agar bisa diakses dari luar
        this._subRegistry = this._subRegistry || {};
        this._subRegistry[colName] = {
            emit,
            invalidate: () => { lastEmittedJson = ''; }
        };

        emit(null);

        const eventHandler = () => emit(null);
        window.addEventListener('jnt_data_updated', eventHandler);

        const unsubShared = this._attachSharedSnapshot(
            colName,
            (data) => {
                isCloudInitialized = true;
                emit(data);
            },
            () => {
                emit(null);
            }
        );

        return () => {
            window.removeEventListener('jnt_data_updated', eventHandler);
            if (typeof unsubShared === 'function') unsubShared();
            if (this._subRegistry && this._subRegistry[colName]) {
                delete this._subRegistry[colName];
            }
        };
    },

    /**
     * Invalidasi cache anti-flicker untuk koleksi tertentu, lalu paksa emit ulang.
     * Panggil ini setelah save/update agar tabel langsung refresh tanpa menunggu
     * onSnapshot (yang bisa tertunda beberapa detik di koneksi lambat).
     */
    forceRefreshSub(colName) {
        if (this._subRegistry && this._subRegistry[colName]) {
            this._subRegistry[colName].invalidate();
            this._subRegistry[colName].emit(null);
        }
    },

    // Helper to get active Shift ID & Active Shift Object
    getActiveShiftId() {
        const shifts = this.getLocalStore('shifts') || [];
        const activeInStore = shifts.find(s => s && s.status === 'AKTIF' && (s.shiftId || s.id));
        if (activeInStore) {
            const activeId = activeInStore.shiftId || activeInStore.id;
            sessionStorage.setItem('jnt_active_shift_id', activeId);
            return activeId;
        }
        const stored = sessionStorage.getItem('jnt_active_shift_id');
        if (stored) return stored;
        const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const fallbackId = `SHIFT-${todayStr}-01`;
        sessionStorage.setItem('jnt_active_shift_id', fallbackId);
        return fallbackId;
    },

    getRealOperatorNames() {
        const users = this.getLocalStore('users') || [];
        const activeUserName = sessionStorage.getItem('jnt_active_username') || "Farizs Hakim";
        const dummyNames = ['rina marlina', 'dedi setiawan', 'budi santoso', 'hamdan hamdani', 'hamdan', 'rizky ramadhan', 'rizky', 'devoleper', 'developer admin'];
        const fromUsers = users
            .filter(u => (u.status || 'Aktif').toLowerCase() !== 'nonaktif')
            .map(u => (u.fullname || u.username || '').trim())
            .filter(n => n && !dummyNames.includes(n.toLowerCase()));
        const unique = Array.from(new Set([activeUserName, ...fromUsers])).filter(n => !dummyNames.includes(n.toLowerCase()));
        return unique.length > 0 ? unique : [activeUserName];
    },

    getActiveShift() {
        const activeId = this.getActiveShiftId();
        const shifts = this.getLocalStore('shifts');
        let found = shifts.find(s => s.shiftId === activeId || s.id === activeId);
        if (!found) {
            found = shifts.find(s => s.status === 'AKTIF');
        }
        const activeUserName = sessionStorage.getItem('jnt_active_username') || "Farizs Hakim";
        const realOps = this.getRealOperatorNames();
        const defaultOp2 = realOps.find(n => n.toLowerCase() !== activeUserName.toLowerCase()) || realOps[0] || activeUserName;
        const dummyNames = ['rina marlina', 'dedi setiawan', 'budi santoso', 'hamdan hamdani', 'hamdan', 'rizky ramadhan', 'rizky'];

        if (!found) {
            const todayStr = new Date().toISOString().slice(0, 10);
            found = {
                id: activeId,
                shiftId: activeId,
                tanggal: todayStr,
                namaShift: "Shift 1 (08:30 - 20:30 WIB)",
                jamMulai: "08:30",
                jamSelesai: "20:30",
                status: "AKTIF",
                operator1: { nama: activeUserName, role: "Operator Utama", tugas: "Monitoring 4 Jam" },
                operator2: { nama: defaultOp2, role: "Operator Pendamping", tugas: "SLA" },
                createdAt: new Date().toISOString()
            };
            this.saveDoc('shifts', activeId, found, true);
        } else {
            // Migrasi otomatis jika masih tersimpan nama dummy legacy atau format jam/penugasan lama
            let modified = false;
            if (found.operator1 && dummyNames.includes((found.operator1.nama || '').toLowerCase().trim())) {
                found.operator1.nama = activeUserName;
                modified = true;
            }
            if (found.operator2 && (!found.operator2.nama || dummyNames.includes((found.operator2.nama || '').toLowerCase().trim()))) {
                if (defaultOp2 && !dummyNames.includes(defaultOp2.toLowerCase())) {
                    found.operator2.nama = defaultOp2;
                    modified = true;
                }
            }
            if (found.operator1 && (found.operator1.tugas === "Monitoring 4H & Incident" || found.operator1.tugas === "Monitoring 4H & Trouble/Laka")) {
                found.operator1.tugas = "Monitoring 4 Jam";
                modified = true;
            }
            if (found.operator2 && (found.operator2.tugas === "SLA Vendor & Master Data" || found.operator2.tugas === "SLA Vendor")) {
                found.operator2.tugas = "SLA";
                modified = true;
            }
            if (found.jamMulai === "08:00" || found.jamMulai === "08:00 WIB") {
                found.jamMulai = "08:30";
                modified = true;
            }
            if (found.jamSelesai === "20:00" || found.jamSelesai === "20:00 WIB") {
                found.jamSelesai = "20:30";
                modified = true;
            }
            if (found.jamMulai === "20:00" || found.jamMulai === "20:00 WIB") {
                found.jamMulai = "20:30";
                modified = true;
            }
            if (found.jamSelesai === "08:00" || found.jamSelesai === "08:00 WIB" || found.jamSelesai === "09:30" || found.jamSelesai === "09:30 WIB") {
                found.jamSelesai = "08:30";
                modified = true;
            }
            if (found.namaShift === "Shift 1 (08:00 - 20:00 WIB)") {
                found.namaShift = "Shift 1 (08:30 - 20:30 WIB)";
                modified = true;
            } else if (found.namaShift === "Shift 2 (20:00 - 08:00 WIB)" || found.namaShift === "Shift 2 (20:30 - 09:30 WIB)") {
                found.namaShift = "Shift 2 (20:30 - 08:30 WIB)";
                modified = true;
            }
            if (modified) {
                this.saveDoc('shifts', found.shiftId || found.id, found, true);
            }
        }
        return found;
    },

    // ----------------------------------------------------
    // 1. AUTO-SEED INITIAL MASTER DATA & TRANSACTIONS
    // ----------------------------------------------------
    async seedInitialDataIfEmpty() {
        try {
            // A. Master Trips & SLA Targets (EXACT MATCH FOR J&T EXPRESS OFFICIAL SLA EXCEL DATABASE)
            const initialMasterTrips = [
                { code: "BDO CDD", rute: "JAKARTA - BANDUNG", tlc: "BANDUNG", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 5.5, targetSLAReturnHours: 5.5, targetSLARoundtripHours: 11.0, status: "ACTIVE" },
                { code: "BDO FUSO", rute: "JAKARTA - BANDUNG", tlc: "BANDUNG", layanan: "FUSO", wilayah: "JAWA", targetSLAOutboundHours: 5.5, targetSLAReturnHours: 4.5, targetSLARoundtripHours: 11.0, status: "ACTIVE" },
                { code: "TKG FUSO", rute: "JAKARTA - LAMPUNG", tlc: "LAMPUNG", layanan: "FUSO", wilayah: "SUMATERA", targetSLAOutboundHours: 13.5, targetSLAReturnHours: 13.5, targetSLARoundtripHours: 27.0, status: "ACTIVE" },
                { code: "TKG CDD", rute: "JAKARTA - LAMPUNG", tlc: "LAMPUNG", layanan: "CDD", wilayah: "SUMATERA", targetSLAOutboundHours: 11.0, targetSLAReturnHours: 11.0, targetSLARoundtripHours: 22.0, status: "ACTIVE" },
                { code: "SRG CDD", rute: "JAKARTA - SEMARANG", tlc: "SEMARANG", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 12.5, targetSLAReturnHours: 12.5, targetSLARoundtripHours: 25.0, status: "ACTIVE" },
                { code: "SRG FUSO", rute: "JAKARTA - SEMARANG", tlc: "SEMARANG", layanan: "FUSO", wilayah: "JAWA", targetSLAOutboundHours: 14.0, targetSLAReturnHours: 14.0, targetSLARoundtripHours: 28.0, status: "ACTIVE" },
                { code: "PLM CDD", rute: "JAKARTA - PALEMBANG", tlc: "PALEMBANG", layanan: "CDD", wilayah: "SUMATERA", targetSLAOutboundHours: 19.67, targetSLAReturnHours: 19.67, targetSLARoundtripHours: 39.33, status: "ACTIVE" },
                { code: "PLM FUSO", rute: "JAKARTA - PALEMBANG", tlc: "PALEMBANG", layanan: "FUSO", wilayah: "SUMATERA", targetSLAOutboundHours: 19.67, targetSLAReturnHours: 19.67, targetSLARoundtripHours: 39.33, status: "ACTIVE" },
                { code: "SOC CDD", rute: "JAKARTA - SOLO", tlc: "SOLO", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 15.5, targetSLAReturnHours: 15.5, targetSLARoundtripHours: 31.0, status: "ACTIVE" },
                { code: "SOC FUSO", rute: "JAKARTA - SOLO", tlc: "SOLO", layanan: "FUSO", wilayah: "JAWA", targetSLAOutboundHours: 15.5, targetSLAReturnHours: 15.5, targetSLARoundtripHours: 31.0, status: "ACTIVE" },
                { code: "JOG CDD", rute: "JAKARTA - YOGYAKARTA", tlc: "YOGYAKARTA", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 16.0, targetSLAReturnHours: 16.0, targetSLARoundtripHours: 32.0, status: "ACTIVE" },
                { code: "JOG FUSO", rute: "JAKARTA - YOGYAKARTA", tlc: "YOGYAKARTA", layanan: "FUSO", wilayah: "JAWA", targetSLAOutboundHours: 20.0, targetSLAReturnHours: 20.0, targetSLARoundtripHours: 40.0, status: "ACTIVE" },
                { code: "PMH CDD", rute: "JAKARTA - PRABUMULIH", tlc: "PRABUMULIH", layanan: "CDD", wilayah: "SUMATERA", targetSLAOutboundHours: 21.0, targetSLAReturnHours: 21.0, targetSLARoundtripHours: 42.0, status: "ACTIVE" },
                { code: "PMH FUSO", rute: "JAKARTA - PRABUMULIH", tlc: "PRABUMULIH", layanan: "FUSO", wilayah: "SUMATERA", targetSLAOutboundHours: 21.0, targetSLAReturnHours: 21.0, targetSLARoundtripHours: 42.0, status: "ACTIVE" },
                { code: "SUB CDD", rute: "JAKARTA - SURABAYA", tlc: "SURABAYA", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 19.0, targetSLAReturnHours: 18.0, targetSLARoundtripHours: 38.0, status: "ACTIVE" },
                { code: "SUB FUSO", rute: "JAKARTA - SURABAYA", tlc: "SURABAYA", layanan: "FUSO", wilayah: "JAWA", targetSLAOutboundHours: 23.0, targetSLAReturnHours: 19.0, targetSLARoundtripHours: 46.0, status: "ACTIVE" },
                { code: "BKS CDD", rute: "JAKARTA - BENGKULU", tlc: "BENGKULU", layanan: "CDD", wilayah: "SUMATERA", targetSLAOutboundHours: 44.0, targetSLAReturnHours: 44.0, targetSLARoundtripHours: 88.0, status: "ACTIVE" },
                { code: "BKS FUSO", rute: "JAKARTA - BENGKULU", tlc: "BENGKULU", layanan: "FUSO", wilayah: "SUMATERA", targetSLAOutboundHours: 44.0, targetSLAReturnHours: 44.0, targetSLARoundtripHours: 88.0, status: "ACTIVE" },
                { code: "DJB CDD", rute: "JAKARTA - JAMBI", tlc: "JAMBI", layanan: "CDD", wilayah: "SUMATERA", targetSLAOutboundHours: 21.0, targetSLAReturnHours: 21.0, targetSLARoundtripHours: 42.0, status: "ACTIVE" },
                { code: "DJB FUSO", rute: "JAKARTA - JAMBI", tlc: "JAMBI", layanan: "FUSO", wilayah: "SUMATERA", targetSLAOutboundHours: 33.0, targetSLAReturnHours: 33.0, targetSLARoundtripHours: 66.0, status: "ACTIVE" },
                { code: "LLG CDD", rute: "JAKARTA - LUBUKLINGGAU", tlc: "LUBUKLINGGAU", layanan: "CDD", wilayah: "SUMATERA", targetSLAOutboundHours: 23.0, targetSLAReturnHours: 23.0, targetSLARoundtripHours: 46.0, status: "ACTIVE" },
                { code: "LLG FUSO", rute: "JAKARTA - LUBUKLINGGAU", tlc: "LUBUKLINGGAU", layanan: "FUSO", wilayah: "SUMATERA", targetSLAOutboundHours: 23.0, targetSLAReturnHours: 23.0, targetSLARoundtripHours: 46.0, status: "ACTIVE" },
                { code: "PKU CDD", rute: "JAKARTA - PEKANBARU", tlc: "PEKANBARU", layanan: "CDD", wilayah: "SUMATERA", targetSLAOutboundHours: 54.0, targetSLAReturnHours: 54.0, targetSLARoundtripHours: 108.0, status: "ACTIVE" },
                { code: "PKU FUSO", rute: "JAKARTA - PEKANBARU", tlc: "PEKANBARU", layanan: "FUSO", wilayah: "SUMATERA", targetSLAOutboundHours: 54.0, targetSLAReturnHours: 54.0, targetSLARoundtripHours: 108.0, status: "ACTIVE" },
                { code: "PDG CDD", rute: "JAKARTA - PADANG", tlc: "PADANG", layanan: "CDD", wilayah: "SUMATERA", targetSLAOutboundHours: 49.0, targetSLAReturnHours: 49.0, targetSLARoundtripHours: 98.0, status: "ACTIVE" },
                { code: "PDG FUSO", rute: "JAKARTA - PADANG", tlc: "PADANG", layanan: "FUSO", wilayah: "SUMATERA", targetSLAOutboundHours: 49.0, targetSLAReturnHours: 49.0, targetSLARoundtripHours: 98.0, status: "ACTIVE" },
                { code: "RPT CDD", rute: "JAKARTA - RANTAUPRAPAT", tlc: "RANTAUPRAPAT", layanan: "CDD", wilayah: "SUMATERA", targetSLAOutboundHours: 48.0, targetSLAReturnHours: 48.0, targetSLARoundtripHours: 96.0, status: "ACTIVE" },
                { code: "RPT FUSO", rute: "JAKARTA - RANTAUPRAPAT", tlc: "RANTAUPRAPAT", layanan: "FUSO", wilayah: "SUMATERA", targetSLAOutboundHours: 50.0, targetSLAReturnHours: 50.0, targetSLARoundtripHours: 100.0, status: "ACTIVE" },
                { code: "MES CDD", rute: "JAKARTA - MEDAN", tlc: "MEDAN", layanan: "CDD", wilayah: "SUMATERA", targetSLAOutboundHours: 71.0, targetSLAReturnHours: 71.0, targetSLARoundtripHours: 142.0, status: "ACTIVE" },
                { code: "MES FUSO", rute: "JAKARTA - MEDAN", tlc: "MEDAN", layanan: "FUSO", wilayah: "SUMATERA", targetSLAOutboundHours: 71.0, targetSLAReturnHours: 71.0, targetSLARoundtripHours: 142.0, status: "ACTIVE" },
                { code: "BTJ CDD", rute: "JAKARTA - ACEH", tlc: "ACEH", layanan: "CDD", wilayah: "SUMATERA", targetSLAOutboundHours: 62.0, targetSLAReturnHours: 62.0, targetSLARoundtripHours: 124.0, status: "ACTIVE" },
                { code: "BTJ FUSO", rute: "JAKARTA - ACEH", tlc: "ACEH", layanan: "FUSO", wilayah: "SUMATERA", targetSLAOutboundHours: 63.0, targetSLAReturnHours: 63.0, targetSLARoundtripHours: 126.0, status: "ACTIVE" },
                { code: "GSK CDD", rute: "JAKARTA - GRESIK", tlc: "GRESIK", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 19.0, targetSLAReturnHours: 19.0, targetSLARoundtripHours: 38.0, status: "ACTIVE" },
                { code: "GSK FUSO", rute: "JAKARTA - GRESIK", tlc: "GRESIK", layanan: "FUSO", wilayah: "JAWA", targetSLAOutboundHours: 19.0, targetSLAReturnHours: 19.0, targetSLARoundtripHours: 38.0, status: "ACTIVE" },
                { code: "TGR CDD", rute: "JAKARTA - TANGERANG", tlc: "TANGERANG", layanan: "CDD", wilayah: "JABODETABEK", targetSLAOutboundHours: 0.5, targetSLAReturnHours: 0.5, targetSLARoundtripHours: 1.0, status: "ACTIVE" },
                { code: "TGR FUSO", rute: "JAKARTA - TANGERANG", tlc: "TANGERANG", layanan: "FUSO", wilayah: "JABODETABEK", targetSLAOutboundHours: 0.5, targetSLAReturnHours: 0.5, targetSLARoundtripHours: 1.0, status: "ACTIVE" },
                { code: "DPK CDD", rute: "JAKARTA - DEPOK", tlc: "DEPOK", layanan: "CDD", wilayah: "JABODETABEK", targetSLAOutboundHours: 2.0, targetSLAReturnHours: 2.0, targetSLARoundtripHours: 4.0, status: "ACTIVE" },
                { code: "DPK FUSO", rute: "JAKARTA - DEPOK", tlc: "DEPOK", layanan: "FUSO", wilayah: "JABODETABEK", targetSLAOutboundHours: 2.0, targetSLAReturnHours: 2.0, targetSLARoundtripHours: 4.0, status: "ACTIVE" },
                { code: "BGR CDD", rute: "JAKARTA - BOGOR", tlc: "BOGOR", layanan: "CDD", wilayah: "JABODETABEK", targetSLAOutboundHours: 2.0, targetSLAReturnHours: 2.0, targetSLARoundtripHours: 4.0, status: "ACTIVE" },
                { code: "BGR FUSO", rute: "JAKARTA - BOGOR", tlc: "BOGOR", layanan: "FUSO", wilayah: "JABODETABEK", targetSLAOutboundHours: 2.5, targetSLAReturnHours: 2.5, targetSLARoundtripHours: 5.0, status: "ACTIVE" },
                { code: "BKI FUSO", rute: "JAKARTA - BEKASI", tlc: "BEKASI", layanan: "FUSO", wilayah: "JABODETABEK", targetSLAOutboundHours: 2.0, targetSLAReturnHours: 2.0, targetSLARoundtripHours: 4.0, status: "ACTIVE" },
                { code: "BKI CDD", rute: "JAKARTA - BEKASI", tlc: "BEKASI", layanan: "CDD", wilayah: "JABODETABEK", targetSLAOutboundHours: 2.0, targetSLAReturnHours: 2.0, targetSLARoundtripHours: 4.0, status: "ACTIVE" },
                { code: "CKR CDD", rute: "JAKARTA - CIKARANG", tlc: "CIKARANG", layanan: "CDD", wilayah: "JABODETABEK", targetSLAOutboundHours: 2.83, targetSLAReturnHours: 2.83, targetSLARoundtripHours: 5.67, status: "ACTIVE" },
                { code: "SEG CDD", rute: "JAKARTA - SERANG", tlc: "SERANG", layanan: "CDD", wilayah: "BANTEN", targetSLAOutboundHours: 1.5, targetSLAReturnHours: 1.5, targetSLARoundtripHours: 3.0, status: "ACTIVE" },
                { code: "SEG FUSO", rute: "JAKARTA - SERANG", tlc: "SERANG", layanan: "FUSO", wilayah: "BANTEN", targetSLAOutboundHours: 1.5, targetSLAReturnHours: 1.5, targetSLARoundtripHours: 3.0, status: "ACTIVE" },
                { code: "JAT CDD", rute: "JAKARTA - JAT", tlc: "JAT", layanan: "CDD", wilayah: "JABODETABEK", targetSLAOutboundHours: 1.5, targetSLAReturnHours: 1.5, targetSLARoundtripHours: 3.0, status: "ACTIVE" },
                { code: "SMI CDD", rute: "JAKARTA - SUKABUMI", tlc: "SUKABUMI", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 6.0, targetSLAReturnHours: 6.0, targetSLARoundtripHours: 12.0, status: "ACTIVE" },
                { code: "TSK CDD", rute: "JAKARTA - TASIKMALAYA", tlc: "TASIKMALAYA", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 10.0, targetSLAReturnHours: 10.0, targetSLARoundtripHours: 20.0, status: "ACTIVE" },
                { code: "TSK FUSO", rute: "JAKARTA - TASIKMALAYA", tlc: "TASIKMALAYA", layanan: "FUSO", wilayah: "JAWA", targetSLAOutboundHours: 10.0, targetSLAReturnHours: 10.0, targetSLARoundtripHours: 20.0, status: "ACTIVE" },
                { code: "CRN CDD", rute: "JAKARTA - CIREBON", tlc: "CIREBON", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 8.5, targetSLAReturnHours: 8.5, targetSLARoundtripHours: 17.0, status: "ACTIVE" },
                { code: "CKP CDD", rute: "JAKARTA - CIKAMPEK", tlc: "CIKAMPEK", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 4.5, targetSLAReturnHours: 4.5, targetSLARoundtripHours: 9.0, status: "ACTIVE" },
                { code: "PTI CDD", rute: "JAKARTA - PATI", tlc: "PATI", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 14.0, targetSLAReturnHours: 14.0, targetSLARoundtripHours: 28.0, status: "ACTIVE" },
                { code: "PWO CDD", rute: "JAKARTA - PURWOKERTO", tlc: "PURWOKERTO", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 12.5, targetSLAReturnHours: 12.5, targetSLARoundtripHours: 25.0, status: "ACTIVE" },
                { code: "MDN CDD", rute: "JAKARTA - MADIUN", tlc: "MADIUN", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 20.0, targetSLAReturnHours: 20.0, targetSLARoundtripHours: 40.0, status: "ACTIVE" },
                { code: "MDN FUSO", rute: "JAKARTA - MADIUN", tlc: "MADIUN", layanan: "FUSO", wilayah: "JAWA", targetSLAOutboundHours: 20.0, targetSLAReturnHours: 20.0, targetSLARoundtripHours: 40.0, status: "ACTIVE" },
                { code: "KDR CDD", rute: "JAKARTA - KEDIRI", tlc: "KEDIRI", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 14.0, targetSLAReturnHours: 14.0, targetSLARoundtripHours: 28.0, status: "ACTIVE" },
                { code: "KDR FUSO", rute: "JAKARTA - KEDIRI", tlc: "KEDIRI", layanan: "FUSO", wilayah: "JAWA", targetSLAOutboundHours: 16.0, targetSLAReturnHours: 16.0, targetSLARoundtripHours: 32.0, status: "ACTIVE" },
                { code: "MLG CDD", rute: "JAKARTA - MALANG", tlc: "MALANG", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 21.0, targetSLAReturnHours: 21.0, targetSLARoundtripHours: 42.0, status: "ACTIVE" },
                { code: "TGL CDD", rute: "JAKARTA - TEGAL", tlc: "TEGAL", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 9.0, targetSLAReturnHours: 9.0, targetSLARoundtripHours: 18.0, status: "ACTIVE" },
                { code: "BAL CDD", rute: "JAKARTA - BALARAJA", tlc: "BALARAJA", layanan: "CDD", wilayah: "BANTEN", targetSLAOutboundHours: 1.5, targetSLAReturnHours: 1.5, targetSLARoundtripHours: 3.0, status: "ACTIVE" },
                { code: "DPS CDD", rute: "JAKARTA - DENPASAR", tlc: "DENPASAR", layanan: "CDD", wilayah: "BALI", targetSLAOutboundHours: 40.0, targetSLAReturnHours: 40.0, targetSLARoundtripHours: 80.0, status: "ACTIVE" },
                { code: "DPS FUSO", rute: "JAKARTA - DENPASAR", tlc: "DENPASAR", layanan: "FUSO", wilayah: "BALI", targetSLAOutboundHours: 43.0, targetSLAReturnHours: 43.0, targetSLARoundtripHours: 86.0, status: "ACTIVE" },
                { code: "WRG CDD", rute: "JAKARTA - WARINGIN", tlc: "WARINGIN", layanan: "CDD", wilayah: "JABODETABEK", targetSLAOutboundHours: 1.0, targetSLAReturnHours: 1.0, targetSLARoundtripHours: 2.0, status: "ACTIVE" },
                { code: "WRG FUSO", rute: "JAKARTA - WARINGIN", tlc: "WARINGIN", layanan: "FUSO", wilayah: "JABODETABEK", targetSLAOutboundHours: 1.25, targetSLAReturnHours: 1.25, targetSLARoundtripHours: 2.5, status: "ACTIVE" },
                { code: "SDP CDD", rute: "JAKARTA - SDP", tlc: "SDP", layanan: "CDD", wilayah: "JABODETABEK", targetSLAOutboundHours: 1.5, targetSLAReturnHours: 1.5, targetSLARoundtripHours: 3.0, status: "ACTIVE" },
                { code: "SDP FUSO", rute: "JAKARTA - SDP", tlc: "SDP", layanan: "FUSO", wilayah: "JABODETABEK", targetSLAOutboundHours: 1.5, targetSLAReturnHours: 1.5, targetSLARoundtripHours: 3.0, status: "ACTIVE" },
                { code: "JBR CDD", rute: "JAKARTA - JEMBER", tlc: "JEMBER", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 29.0, targetSLAReturnHours: 29.0, targetSLARoundtripHours: 58.0, status: "ACTIVE" },
                { code: "JBR FUSO", rute: "JAKARTA - JEMBER", tlc: "JEMBER", layanan: "FUSO", wilayah: "JAWA", targetSLAOutboundHours: 29.0, targetSLAReturnHours: 29.0, targetSLARoundtripHours: 58.0, status: "ACTIVE" },
                { code: "MDR CDD", rute: "JAKARTA - MADURA", tlc: "MADURA", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 20.0, targetSLAReturnHours: 20.0, targetSLARoundtripHours: 40.0, status: "ACTIVE" },
                { code: "MDR FUSO", rute: "JAKARTA - MADURA", tlc: "MADURA", layanan: "FUSO", wilayah: "JAWA", targetSLAOutboundHours: 20.0, targetSLAReturnHours: 20.0, targetSLARoundtripHours: 40.0, status: "ACTIVE" },
                { code: "PRO CDD", rute: "JAKARTA - PROBOLINGGO", tlc: "PROBOLINGGO", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 22.0, targetSLAReturnHours: 22.0, targetSLARoundtripHours: 44.0, status: "ACTIVE" },
                { code: "LMG CDD", rute: "JAKARTA - LAMONGAN", tlc: "LAMONGAN", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 19.5, targetSLAReturnHours: 19.5, targetSLARoundtripHours: 39.0, status: "ACTIVE" },
                { code: "BTN FUSO", rute: "JAKARTA - BANTEN", tlc: "BANTEN", layanan: "FUSO", wilayah: "BANTEN", targetSLAOutboundHours: 3.0, targetSLAReturnHours: 3.0, targetSLARoundtripHours: 6.0, status: "ACTIVE" },
                { code: "BTN CDD", rute: "JAKARTA - BANTEN", tlc: "BANTEN", layanan: "CDD", wilayah: "BANTEN", targetSLAOutboundHours: 2.5, targetSLAReturnHours: 2.5, targetSLARoundtripHours: 5.0, status: "ACTIVE" },
                { code: "TKG KONTAINER", rute: "JAKARTA - LAMPUNG", tlc: "LAMPUNG", layanan: "KONTAINER", wilayah: "SUMATERA", targetSLAOutboundHours: 13.0, targetSLAReturnHours: 13.0, targetSLARoundtripHours: 26.0, status: "ACTIVE" },
                { code: "PLM KONTAINER", rute: "JAKARTA - PALEMBANG", tlc: "PALEMBANG", layanan: "KONTAINER", wilayah: "SUMATERA", targetSLAOutboundHours: 19.75, targetSLAReturnHours: 19.75, targetSLARoundtripHours: 39.5, status: "ACTIVE" },
                { code: "SUB KONTAINER", rute: "JAKARTA - SURABAYA", tlc: "SURABAYA", layanan: "KONTAINER", wilayah: "JAWA", targetSLAOutboundHours: 20.0, targetSLAReturnHours: 20.0, targetSLARoundtripHours: 40.0, status: "ACTIVE" },
                { code: "MDN KONTAINER", rute: "JAKARTA - MADIUN", tlc: "MADIUN", layanan: "KONTAINER", wilayah: "JAWA", targetSLAOutboundHours: 20.0, targetSLAReturnHours: 20.0, targetSLARoundtripHours: 40.0, status: "ACTIVE" },
                { code: "CIM CDD", rute: "JAKARTA - CIMAHI", tlc: "CIMAHI", layanan: "CDD", wilayah: "JAWA", targetSLAOutboundHours: 4.5, targetSLAReturnHours: 4.5, targetSLARoundtripHours: 9.0, status: "ACTIVE" },
                { code: "CIM FUSO", rute: "JAKARTA - CIMAHI", tlc: "CIMAHI", layanan: "FUSO", wilayah: "JAWA", targetSLAOutboundHours: 5.5, targetSLAReturnHours: 5.5, targetSLARoundtripHours: 11.0, status: "ACTIVE" }
            ];

            if (this.getLocalStore('master_trips').length === 0) {
                this.saveLocalStore('master_trips', initialMasterTrips.map(t => ({ id: t.code, ...t })));
            }
            if (window.db) {
                const tripsSnap = await window.db.collection('master_trips').get().catch(() => ({ empty: true }));
                if (tripsSnap.empty) {
                    for (const t of initialMasterTrips) {
                        await window.db.collection('master_trips').doc(t.code).set(t);
                    }
                }
            }

            // B. Master Fleets
            const initialFleets = [
                { platNomor: "B 9134 PXX", tipe: "FUSO Box", vendor: "PT. SERIKAT HANTAR EKSPEDISI (SERYU)", status: "Siap Jalan" },
                { platNomor: "B 9041 SXX", tipe: "CDD Long", vendor: "PT. ASIA PASIFIK LOGISTIK (APL)", status: "Siap Jalan" },
                { platNomor: "B 9812 BKN", tipe: "CDD Standard", vendor: "PT. JET TRANSPORT SERVICES (JTS)", status: "Siap Jalan" },
                { platNomor: "B 9356 PKK", tipe: "FUSO Wingbox", vendor: "PT. SOLUSI TRANSPORTASI SEMESTA (SOLUSI)", status: "Siap Jalan" },
                { platNomor: "B 9201 SKK", tipe: "FUSO Box", vendor: "PT. SOLUSI DUNIA EXPEDISI (SDE)", status: "Siap Jalan" }
            ];

            if (this.getLocalStore('master_fleets').length === 0) {
                this.saveLocalStore('master_fleets', initialFleets.map(f => ({ id: f.platNomor.replace(/\s+/g, ''), ...f })));
            }
            if (window.db) {
                const fleetsSnap = await window.db.collection('master_fleets').get().catch(() => ({ empty: true }));
                if (fleetsSnap.empty) {
                    for (const f of initialFleets) {
                        await window.db.collection('master_fleets').doc(f.platNomor.replace(/\s+/g, '')).set(f);
                    }
                }
            }

            // B2. Master Vendors (13 Official Vendors)
            const initialVendors = [
                { code: "SERYU", nama: "PT. SERIKAT HANTAR EKSPEDISI (SERYU)", status: "AKTIF" },
                { code: "APL", nama: "PT. ASIA PASIFIK LOGISTIK (APL)", status: "AKTIF" },
                { code: "KLS", nama: "PT. KENCANA LOGISTIK SAMUDERA (KLS)", status: "AKTIF" },
                { code: "JTS", nama: "PT. JET TRANSPORT SERVICES (JTS)", status: "AKTIF" },
                { code: "CHIJUN", nama: "PT CHIJUN SMART FREIGHT (CHIJUN)", status: "AKTIF" },
                { code: "PAL", nama: "PT. PESONA ABADI LOGISTIK (PAL)", status: "AKTIF" },
                { code: "AB", nama: "PT ANUGERAH BERSATU (AB)", status: "AKTIF" },
                { code: "SOLUSI", nama: "PT. SOLUSI TRANSPORTASI SEMESTA (SOLUSI)", status: "AKTIF" },
                { code: "REYA", nama: "PT. REYA BAHAGIA ABADI (REYA)", status: "AKTIF" },
                { code: "SDE", nama: "PT. SOLUSI DUNIA EXPEDISI (SDE)", status: "AKTIF" },
                { code: "MTI", nama: "PT. MEDIA TRANS INDO (MTI)", status: "AKTIF" },
                { code: "LNP", nama: "LNP", status: "AKTIF" },
                { code: "FASTRANS", nama: "PT. FASTRANS LOGISTIK INDONESIA (FASTRANS)", status: "AKTIF" }
            ];

            // Registri singkatan vendor terpusat — dipakai oleh semua modul
            JNTFirebaseService._vendorMap = {
                SERYU: "PT. SERIKAT HANTAR EKSPEDISI (SERYU)",
                APL: "PT. ASIA PASIFIK LOGISTIK (APL)",
                KLS: "PT. KENCANA LOGISTIK SAMUDERA (KLS)",
                JTS: "PT. JET TRANSPORT SERVICES (JTS)",
                CHIJUN: "PT CHIJUN SMART FREIGHT (CHIJUN)",
                PAL: "PT. PESONA ABADI LOGISTIK (PAL)",
                AB: "PT ANUGERAH BERSATU (AB)",
                SOLUSI: "PT. SOLUSI TRANSPORTASI SEMESTA (SOLUSI)",
                REYA: "PT. REYA BAHAGIA ABADI (REYA)",
                SDE: "PT. SOLUSI DUNIA EXPEDISI (SDE)",
                MTI: "PT. MEDIA TRANS INDO (MTI)",
                LNP: "LNP",
                FASTRANS: "PT. FASTRANS LOGISTIK INDONESIA (FASTRANS)"
            };
            JNTFirebaseService._vendorList = initialVendors;

            if (this.getLocalStore('master_vendors').length === 0) {
                this.saveLocalStore('master_vendors', initialVendors.map(v => ({ id: v.code, ...v })));
            }
            if (window.db) {
                const vendorsSnap = await window.db.collection('master_vendors').get().catch(() => ({ empty: true }));
                if (vendorsSnap.empty) {
                    for (const v of initialVendors) {
                        await window.db.collection('master_vendors').doc(v.code).set(v);
                    }
                }
            }

            // C. Master Drivers
            const initialDrivers = [
                { nama: "Nasrul F.", phone: "0812-1111-2222", sim: "B2 Umum", status: "Aktif" },
                { nama: "Dian OS", phone: "0812-3333-4444", sim: "B2 Umum", status: "Aktif" },
                { nama: "Yosep P.", phone: "0812-5555-6666", sim: "B1 Umum", status: "Aktif" },
                { nama: "Ahmad K.", phone: "0812-7777-8888", sim: "B1 Umum", status: "Aktif" },
                { nama: "Budi S.", phone: "0812-9999-0000", sim: "B2 Umum", status: "Aktif" }
            ];

            if (this.getLocalStore('master_drivers').length === 0) {
                this.saveLocalStore('master_drivers', initialDrivers.map(d => ({ id: d.nama.toLowerCase().replace(/\s+/g, '_'), ...d })));
            }
            if (window.db) {
                const driversSnap = await window.db.collection('master_drivers').get().catch(() => ({ empty: true }));
                if (driversSnap.empty) {
                    for (const d of initialDrivers) {
                        await window.db.collection('master_drivers').doc(d.nama.toLowerCase().replace(/\s+/g, '_')).set(d);
                    }
                }
            }

            // D. Master Alasan Keterlambatan
            const initialReasons = [
                { id: "R01", alasan: "Ban Pecah / Kerusakan Ban" },
                { id: "R02", alasan: "Mogok / Mesin Overheat" },
                { id: "R03", alasan: "Kemacetan Parah Jalur Tol" },
                { id: "R04", alasan: "Antrean Panjang Pelabuhan / Penyeberangan" },
                { id: "R05", alasan: "Cuaca Buruk / Hujan Deras & Banjir" },
                { id: "R06", alasan: "Kendala Administrasi / Dokumen Gateway" }
            ];

            if (this.getLocalStore('master_reasons').length === 0) {
                this.saveLocalStore('master_reasons', initialReasons);
            }
            if (window.db) {
                const reasonsSnap = await window.db.collection('master_reasons').get().catch(() => ({ empty: true }));
                if (reasonsSnap.empty) {
                    for (const r of initialReasons) {
                        await window.db.collection('master_reasons').doc(r.id).set(r);
                    }
                }
            }

            // E. Seed Users Collection
            const initialUsers = [
                { username: "farizs", fullname: "Farizs Hakim", email: "farizs.hakim@jtexpress.co.id", phone: "0812-3456-7890", role: "Super Admin", tlc: "Head Office", status: "Aktif", createdAt: "2026-06-10 14:25" }
            ];

            if (this.getLocalStore('users').length === 0) {
                this.saveLocalStore('users', initialUsers.map(u => ({ id: u.username.toLowerCase(), ...u })));
            }
            if (window.db) {
                const usersSnap = await window.db.collection('users').get().catch(() => ({ empty: true }));
                if (usersSnap.empty) {
                    for (const u of initialUsers) {
                        await window.db.collection('users').doc(u.username.toLowerCase()).set(u);
                    }
                }
            }

            // F. Seed Active Shift Data
            const realOps = this.getRealOperatorNames();
            const op2Initial = realOps.find(n => n.toLowerCase() !== "farizs hakim") || realOps[0] || "Farizs Hakim";
            const activeShiftObj = {
                shiftId: "SHIFT-20261111-01",
                tanggal: new Date().toISOString().slice(0, 10),
                namaShift: "Shift 1 (08:30 - 20:30 WIB)",
                status: "AKTIF",
                jamMulai: "08:30",
                jamSelesai: "20:30",
                operator1: { nama: "Farizs Hakim", role: "Operator Utama", tugas: "Monitoring 4 Jam" },
                operator2: { nama: op2Initial, role: "Operator Pendamping", tugas: "SLA" }
            };

            if (this.getLocalStore('shifts').length === 0) {
                this.saveLocalStore('shifts', [activeShiftObj]);
            }
            if (window.db) {
                const shiftSnap = await window.db.collection('shifts').get().catch(() => ({ empty: true }));
                if (shiftSnap.empty) {
                    await window.db.collection('shifts').doc(activeShiftObj.shiftId).set(activeShiftObj);
                }
            }

            // G. Seed Initial Trouble & Laka Incidents
            const initialTroubles = [
                {
                    incidentId: "INC-20261002-01",
                    id: "INC-20261002-01",
                    kodeTugas: "DBGX2610020004",
                    jenis: "Trouble",
                    kategoriTrouble: "Ban Pecah / Kerusakan Ban",
                    severity: "MEDIUM",
                    lokasiKejadian: "Tol Cikampek KM 47",
                    waktuKejadian: "02/10/2026 10:35",
                    platNomor: "B 9356 PKK",
                    driver: "Yosep P.",
                    vendor: "PT. SOLUSI TRANSPORTASI SEMESTA (SOLUSI)",
                    rute: "JAKARTA - PALEMBANG (PLM FUSO)",
                    deskripsi: "Ban belakang kanan pecah, sedang proses penggantian ban cadangan.",
                    dilaporkanOleh: "Farizs Hakim",
                    status: "DALAM PENANGANAN",
                    shiftId: "SHIFT-20261111-01",
                    createdAt: new Date().toISOString(),
                    history: [
                        {
                            time: "02/10/2026 10:35",
                            note: "Laporan insiden ban pecah diterima dari driver.",
                            status: "OPEN",
                            user: "Farizs Hakim"
                        },
                        {
                            time: "02/10/2026 10:45",
                            note: "Tim mekanik rekanan vendor meluncur ke lokasi kejadian.",
                            status: "DALAM PENANGANAN",
                            user: "Farizs Hakim"
                        }
                    ]
                },
                {
                    incidentId: "INC-20261001-02",
                    id: "INC-20261001-02",
                    kodeTugas: "DBGX2610020002",
                    jenis: "Trouble",
                    kategoriTrouble: "Mogok / Mesin Overheat",
                    severity: "HIGH",
                    lokasiKejadian: "Rest Area KM 208 Cipali",
                    waktuKejadian: "01/10/2026 23:15",
                    platNomor: "B 9041 SXX",
                    driver: "Dian OS",
                    vendor: "PT. ASIA PASIFIK LOGISTIK (APL)",
                    rute: "JAKARTA - SEMARANG (SRG FUSO)",
                    deskripsi: "Radiator panas berlebih, air pendingin diganti dan armada kembali jalan.",
                    dilaporkanOleh: "Rina Marlina",
                    status: "SUDAH SELESAI",
                    shiftId: "SHIFT-20261111-01",
                    createdAt: new Date().toISOString(),
                    history: [
                        {
                            time: "01/10/2026 23:15",
                            note: "Armada berhenti di Rest Area 208 karena indikator suhu mesin tinggi.",
                            status: "OPEN",
                            user: "Rina Marlina"
                        },
                        {
                            time: "02/10/2026 00:20",
                            note: "Mesin telah dingin dan air radiator diisi ulang. Unit melanjutkan perjalanan normal.",
                            status: "SUDAH SELESAI",
                            user: "Rina Marlina"
                        }
                    ]
                }
            ];

            // G. Clean up any legacy seeded demo data (NO DUMMY DATA IN PRODUCTION)
            this._purgeLegacyDemoData();

            // H. Seed Initial Transactions & Incidents — DISABLED (100% REAL USER DATA ONLY)
            const IS_DEMO_MODE = false;
            if (IS_DEMO_MODE && this.getLocalStore('incoming').length === 0) {
                const initialIncoming = [
                    {
                        kodeTugas: "DBGX2610020001",
                        trip: "JOG CDD",
                        tlc: "JOG CDD",
                        namaRute: "JAKARTA - YOGYA",
                        tripType: "ADD",
                        wilayah: "JAWA",
                        platNomor: "B 9134 PXX",
                        vendor: "PT. SERIKAT HANTAR EKSPEDISI (SERYU)",
                        driver1: "Nasrul F.",
                        driver2: "Budi S.",
                        jamBerangkat: "02/10/2026 09:00",
                        estimasiSampai: "03/10/2026 01:00",
                        totalAwb: 6420,
                        sisaAwb: 0,
                        status: "SEDANG DIPROSES",
                        targetSLAOutboundHours: 16,
                        targetSLAReturnHours: 16,
                        targetSLARoundtripHours: 32,
                        inputBy: "Farizs Hakim",
                        shiftId: "SHIFT-20261111-01"
                    },
                    {
                        kodeTugas: "DBGX2610020002",
                        trip: "SRG FUSO",
                        tlc: "SRG FUSO",
                        namaRute: "JAKARTA - SEMARANG",
                        tripType: "ADD",
                        wilayah: "JAWA",
                        platNomor: "B 9041 SXX",
                        vendor: "PT. ASIA PASIFIK LOGISTIK (APL)",
                        driver1: "Dian OS",
                        driver2: "Agus T.",
                        jamBerangkat: "01/10/2026 21:00",
                        estimasiSampai: "02/10/2026 12:00",
                        totalAwb: 8150,
                        sisaAwb: 0,
                        status: "SEDANG DIPROSES",
                        targetSLAOutboundHours: 15,
                        targetSLAReturnHours: 15,
                        targetSLARoundtripHours: 30,
                        inputBy: "Rina Marlina",
                        shiftId: "SHIFT-20261111-01"
                    },
                    {
                        kodeTugas: "DBGX2610020003",
                        trip: "BDG CDD",
                        tlc: "BDG CDD",
                        namaRute: "JAKARTA - BANDUNG",
                        tripType: "ADD",
                        wilayah: "JAWA",
                        platNomor: "B 9201 TXX",
                        vendor: "PT. SOLUSI DUNIA EXPEDISI (SDE)",
                        driver1: "Heri K.",
                        driver2: "Rahmat M.",
                        jamBerangkat: "02/10/2026 05:30",
                        estimasiSampai: "02/10/2026 11:30",
                        totalAwb: 4120,
                        sisaAwb: 0,
                        status: "SEDANG DIPROSES",
                        targetSLAOutboundHours: 6,
                        targetSLAReturnHours: 6,
                        targetSLARoundtripHours: 12,
                        inputBy: "Farizs Hakim",
                        shiftId: "SHIFT-20261111-01"
                    },
                    {
                        kodeTugas: "DBGX2610020004",
                        trip: "PLM FUSO",
                        tlc: "PLM FUSO",
                        namaRute: "JAKARTA - PALEMBANG",
                        tripType: "ADD",
                        wilayah: "SUMATERA",
                        platNomor: "B 9356 PKK",
                        vendor: "PT. SOLUSI TRANSPORTASI SEMESTA (SOLUSI)",
                        driver1: "Yosep P.",
                        driver2: "Yuda R.",
                        jamBerangkat: "01/10/2026 08:00",
                        estimasiSampai: "02/10/2026 04:00",
                        totalAwb: 7430,
                        sisaAwb: 0,
                        status: "KENDALA",
                        targetSLAOutboundHours: 20,
                        targetSLAReturnHours: 20,
                        targetSLARoundtripHours: 40,
                        inputBy: "Farizs Hakim",
                        shiftId: "SHIFT-20261111-01"
                    },
                    {
                        kodeTugas: "DBGX2610020005",
                        trip: "SUB FUSO",
                        tlc: "SUB FUSO",
                        namaRute: "JAKARTA - SURABAYA",
                        tripType: "ADD",
                        wilayah: "JAWA",
                        platNomor: "B 9812 WXX",
                        vendor: "PT. JET TRANSPORT SERVICES (JTS)",
                        driver1: "Bambang U.",
                        driver2: "Eko S.",
                        jamBerangkat: "01/10/2026 10:00",
                        estimasiSampai: "02/10/2026 06:00",
                        totalAwb: 9100,
                        sisaAwb: 0,
                        status: "SUDAH SELESAI",
                        jamSampaiAktual: "02/10/2026 05:30",
                        targetSLAOutboundHours: 20,
                        targetSLAReturnHours: 20,
                        targetSLARoundtripHours: 40,
                        inputBy: "Rina Marlina",
                        shiftId: "SHIFT-20261111-01"
                    },
                    {
                        kodeTugas: "DBGX2610020006",
                        trip: "TKG CDD",
                        tlc: "TKG CDD",
                        namaRute: "JAKARTA - LAMPUNG",
                        tripType: "ADD",
                        wilayah: "SUMATERA",
                        platNomor: "B 9400 ERR",
                        vendor: "PT. PESONA ABADI LOGISTIK (PAL)",
                        driver1: "Untung S.",
                        driver2: "",
                        jamBerangkat: "",
                        estimasiSampai: "",
                        totalAwb: 3000,
                        sisaAwb: 3000,
                        status: "DRAFT INCOMPLETE",
                        targetSLAOutboundHours: 0,
                        targetSLAReturnHours: 0,
                        targetSLARoundtripHours: 0,
                        inputBy: "Farizs Hakim",
                        shiftId: "SHIFT-20261111-01"
                    }
                ];

                for (const item of initialIncoming) {
                    await this.saveDoc('incoming', item.kodeTugas, item, true);

                    // Outbound SLA
                    await this.saveDoc('sla_outbound', item.kodeTugas, {
                        kodeTugas: item.kodeTugas,
                        trip: item.trip,
                        namaRute: item.namaRute,
                        platNomor: item.platNomor,
                        vendor: item.vendor,
                        driver1: item.driver1,
                        driver2: item.driver2,
                        totalAwb: item.totalAwb || 0,
                        jamBerangkat: item.jamBerangkat,
                        jamSampaiAktual: item.jamSampaiAktual || (item.status === 'SUDAH SELESAI' ? "02/10/2026 05:30" : ""),
                        durasiBerangkatMinutes: item.status === 'SUDAH SELESAI' ? 1170 : 0,
                        targetSLAHours: item.targetSLAOutboundHours,
                        lateMinutes: 0,
                        statusSla: item.status === 'SUDAH SELESAI' ? "ON TIME" : (item.status === 'KENDALA' ? "KENDALA" : "BERJALAN"),
                        alasan: item.status === 'SUDAH SELESAI' ? "Lancar" : "",
                        inputBy: item.inputBy,
                        shiftId: item.shiftId
                    }, true);

                    // Roundtrip SLA
                    await this.saveDoc('sla_roundtrip', item.kodeTugas, {
                        kodeTugas: item.kodeTugas,
                        trip: item.trip,
                        wilayah: item.wilayah,
                        targetSLAPP: item.targetSLARoundtripHours,
                        durasiBerangkatMinutes: item.status === 'SUDAH SELESAI' ? 1170 : 0,
                        durasiBalikanMinutes: 0,
                        totalDurasiPPMinutes: item.status === 'SUDAH SELESAI' ? 1170 : 0,
                        totalLatePPMinutes: 0,
                        statusRoundtrip: "WAITING_RETURN",
                        keterangan: "⏳ Menunggu data perjalanan balikan dari Gateway"
                    }, true);

                    // Monitoring 4H Record (sinkron langsung saat inisialisasi)
                    const slotKeys24 = this.getMonitoringSlotKeys();
                    const depSlotIdx = this.getDepartureSlotIndex(item.jamBerangkat);
                    const departureSlotKey = slotKeys24[depSlotIdx] || '00:00';
                    const initialSlots = {};
                    slotKeys24.forEach(k => { initialSlots[k] = null; });
                    if (item.jamBerangkat) {
                        initialSlots[departureSlotKey] = {
                            lokasi: "OUT JKT999",
                            keterangan: "Keberangkatan Awal",
                            jenisUpdate: "Lokasi Normal",
                            jamUpdateAktual: item.jamBerangkat,
                            inputBy: item.inputBy,
                            shiftId: item.shiftId,
                            statusUpdate: "SUDAH UPDATE"
                        };
                    }

                    await this.saveDoc('monitoring_4h', item.kodeTugas, {
                        kodeTugas: item.kodeTugas,
                        tanggalMonitoring: item.jamBerangkat ? item.jamBerangkat.split(' ')[0] : new Date().toISOString().split('T')[0],
                        trip: item.trip,
                        namaRute: item.namaRute,
                        platNomor: item.platNomor,
                        vendor: item.vendor,
                        driver1: item.driver1,
                        jamBerangkat: item.jamBerangkat || "",
                        slots: initialSlots,
                        lastUpdateSlot: departureSlotKey,
                        lastUpdateLokasi: "OUT JKT999",
                        lastUpdateTime: item.jamBerangkat || "",
                        lastUpdateBy: item.inputBy,
                        statusPerjalanan: item.status === 'SUDAH SELESAI' ? 'COMPLETED' : (item.status === 'KENDALA' ? 'KENDALA' : 'ON PROGRESS')
                    }, true);
                }
            }

            console.log("✅ Dual SSOT Master, SLA, Users & Troubles Initial Data Seeding completed.");
        } catch (err) {
            console.warn("⚠️ Dual SSOT Seeding notice:", err.message);
        }
    },

    // ----------------------------------------------------
    // 2. MASTER DATA ENGINE (LOOKUP & SAFE DELETION)
    // ----------------------------------------------------
    /**
     * Normalisasi nama vendor ke 12 Vendor Resmi J&T Express.
     * Jika vendor tidak dikenal / kosong, coba lookup dari plat nomor di master_fleets.
     */
    /**
     * Normalisasi nama vendor ke 12 Vendor Resmi J&T Express atau vendor yang tertera di Excel.
     * Tidak pernah menimpa vendor 3PL menjadi 'J&T Express'.
     */
    _purgeLegacyDemoData() {
        const DEMO_TRIP_IDS = new Set([
            'DBGX2610020001', 'DBGX2610020002', 'DBGX2610020003',
            'DBGX2610020004', 'DBGX2610020005', 'DBGX2610020006',
            '4234234', 'DBDBDBDB'
        ]);
        const DEMO_TROUBLE_IDS = new Set(['INC-20261002-01', 'INC-20261001-02']);

        ['incoming', 'sla_outbound', 'sla_roundtrip', 'monitoring_4h'].forEach(col => {
            const list = this.getLocalStore(col) || [];
            const filtered = list.filter(item => !DEMO_TRIP_IDS.has(item.kodeTugas || item.id));
            if (filtered.length !== list.length) {
                this.saveLocalStore(col, filtered);
            }
            if (window.db) {
                DEMO_TRIP_IDS.forEach(id => {
                    window.db.collection(col).doc(id).delete().catch(() => { });
                });
            }
        });

        const trList = this.getLocalStore('troubles') || [];
        const trFiltered = trList.filter(item => !DEMO_TROUBLE_IDS.has(item.incidentId || item.id) && !DEMO_TRIP_IDS.has(item.kodeTugas));
        if (trFiltered.length !== trList.length) {
            this.saveLocalStore('troubles', trFiltered);
        }
        if (window.db) {
            DEMO_TROUBLE_IDS.forEach(id => {
                window.db.collection('troubles').doc(id).delete().catch(() => { });
            });
        }
    },

    /**
     * Normalisasi & Perbaikan Otomatis Timestamp Kedatangan (jamSampaiAktual) terhadap jamBerangkat.
     * Memperbaiki kasus di mana file Excel Monitoring 4H di-upload pada hari berbeda tanpa kolom tanggal berangkat,
     * sehingga tanggal jamSampaiAktual tercatat sebagai tanggal upload (selisih > 7 hari dari jamBerangkat).
     */
    normalizeArrivalAgainstDeparture(jamBerangkatStr, jamSampaiStr, targetSLAHours = 16, monSlots = null) {
        if (!jamSampaiStr) return '';
        const cleanArr = String(jamSampaiStr).trim();
        if (!cleanArr || /^(kosong|belum|nihil|onroad|on\s*road|-|—|null|undefined|n\/a)$/i.test(cleanArr)) {
            return '';
        }
        if (!jamBerangkatStr || !window.SLACountdownEngine) return cleanArr;

        const depDate = window.SLACountdownEngine.parseTimestamp(jamBerangkatStr);
        const arrDate = window.SLACountdownEngine.parseTimestamp(cleanArr);
        if (!depDate || !arrDate) return cleanArr;

        const diffMs = arrDate.getTime() - depDate.getTime();
        const maxReasonableMs = 7 * 24 * 3600 * 1000; // 7 hari (maksimum slot monitoring 4H)

        // Jika tanggal sampai melompat > 7 hari atau < 0 (karena tanggal upload dipakai saat import slot 4H)
        if (diffMs > maxReasonableMs || diffMs < 0) {
            // Hitung estimasi dayOffset dari slot IN di monitoring_4h atau dari targetSLAHours
            let dayOffset = 0;
            if (monSlots && typeof monSlots === 'object') {
                for (const [sk, sVal] of Object.entries(monSlots)) {
                    if (sVal && sVal.lokasi) {
                        const uLoc = String(sVal.lokasi).toUpperCase().trim();
                        if (!uLoc.startsWith('OUT') && (/^IN(?:\s|$|[-:(])/.test(uLoc) || uLoc.includes('GATEWAY IN') || uLoc.includes('GW IN') || uLoc.includes('SAMPAI') || sVal.jenisUpdate === 'Sampai')) {
                            const dm = sk.match(/^D(\d+)_/i);
                            if (dm) dayOffset = Math.max(0, parseInt(dm[1], 10) - 1);
                            break;
                        }
                    }
                }
            }

            const fixedArr = new Date(
                depDate.getFullYear(),
                depDate.getMonth(),
                depDate.getDate() + dayOffset,
                arrDate.getHours(),
                arrDate.getMinutes(),
                0
            );
            // Jika jam sampai pada hari yang sama ternyata lebih awal dari jam berangkat (berangkat malam, sampai besoknya)
            while (fixedArr.getTime() <= depDate.getTime()) {
                fixedArr.setDate(fixedArr.getDate() + 1);
            }
            const pad = n => String(n).padStart(2, '0');
            return `${pad(fixedArr.getMonth() + 1)}-${pad(fixedArr.getDate())}-${fixedArr.getFullYear()} ${pad(fixedArr.getHours())}:${pad(fixedArr.getMinutes())}`;
        }

        return this.formatStandardDateTime(cleanArr) || cleanArr;
    },

    normalizeVendorName(rawVendor, platNomor = '') {
        const raw = String(rawVendor || '').trim();
        const rawUpper = raw.toUpperCase();

        if (rawUpper) {
            if (rawUpper.includes('SERIKAT') || /\bSERYU\b/.test(rawUpper)) {
                return 'PT. SERIKAT HANTAR EKSPEDISI (SERYU)';
            }
            if (rawUpper.includes('ASIA PASIFIK') || /\bAPL\b/.test(rawUpper)) {
                return 'PT. ASIA PASIFIK LOGISTIK (APL)';
            }
            if (rawUpper.includes('KENCANA') || /\bKLS\b/.test(rawUpper)) {
                return 'PT. KENCANA LOGISTIK SAMUDERA (KLS)';
            }
            if (rawUpper.includes('MEDIA TRANS') || /\bMTI\b/.test(rawUpper)) {
                return 'PT. MEDIA TRANS INDO (MTI)';
            }
            if (rawUpper.includes('CHIJUN') || rawUpper.includes('CHIUN') || rawUpper.includes('SMART FREIGHT')) {
                return 'PT CHIJUN SMART FREIGHT (CHIJUN)';
            }
            if (rawUpper.includes('SOLUSI DUNIA') || /\bSDE\b/.test(rawUpper)) {
                return 'PT. SOLUSI DUNIA EXPEDISI (SDE)';
            }
            if (rawUpper.includes('SOLUSI TRANSPORTASI') || /\bPT\.?\s*SOLUSI\b/.test(rawUpper) || rawUpper === 'SOLUSI' || /\(SOLUSI\)/.test(rawUpper)) {
                return 'PT. SOLUSI TRANSPORTASI SEMESTA (SOLUSI)';
            }
            if (rawUpper.includes('JET TRANSPORT') || /\bJTS\b/.test(rawUpper)) {
                return 'PT. JET TRANSPORT SERVICES (JTS)';
            }
            if (rawUpper.includes('ANUGERAH') || /\bAB\b/.test(rawUpper) || rawUpper.includes('(AB)')) {
                return 'PT ANUGERAH BERSATU (AB)';
            }
            if (/\bREYA\b/.test(rawUpper) || rawUpper.includes('REYA BAHAGIA')) {
                return 'PT. REYA BAHAGIA ABADI (REYA)';
            }
            if (rawUpper.includes('PESONA') || /\bPAL\b/.test(rawUpper) || rawUpper.includes('(PAL)')) {
                return 'PT. PESONA ABADI LOGISTIK (PAL)';
            }
            if (/\bLNP\b/.test(rawUpper)) {
                return 'LNP';
            }
            if (rawUpper.includes('FASTRANS')) {
                return 'PT. FASTRANS LOGISTIK INDONESIA (FASTRANS)';
            }
            // Jika nama vendor ada di Excel dan BUKAN J&T / Global Jet, pertahankan nama vendor tersebut!
            if (!rawUpper.includes('JNT') && !rawUpper.includes('J&T') && !rawUpper.includes('GLOBAL JET') && rawUpper !== '-' && rawUpper !== 'NULL' && rawUpper !== 'UNDEFINED' && raw.toLowerCase() !== 'semua vendor') {
                return raw;
            }
        }

        // Cek Lookup Plat Nomor jika vendor di Excel kosong atau berisi teks J&T
        const fleetVendor = this.getFleetVendorByPlat(platNomor);
        if (fleetVendor) return fleetVendor;

        // Jika raw adalah nama custom lain dari Excel
        if (raw && raw !== '-' && raw !== 'null' && raw !== 'undefined' && raw.toLowerCase() !== 'semua vendor' && !rawUpper.includes('JNT') && !rawUpper.includes('J&T') && !rawUpper.includes('GLOBAL JET')) {
            return raw;
        }

        // Fallback vendor 3PL resmi: SERYU (jangan pernah default ke 'J&T Express' untuk data vendor)
        return 'PT. SERIKAT HANTAR EKSPEDISI (SERYU)';
    },

    getFleetVendorByPlat(platNomor = '') {
        const platClean = String(platNomor || '').replace(/\s+/g, '').toUpperCase();
        if (!platClean) return '';
        const fleetMap = {
            'B9134PXX': 'PT. SERIKAT HANTAR EKSPEDISI (SERYU)',
            'B9041SXX': 'PT. ASIA PASIFIK LOGISTIK (APL)',
            'B9812BKN': 'PT. JET TRANSPORT SERVICES (JTS)',
            'B9812WXX': 'PT. JET TRANSPORT SERVICES (JTS)',
            'B9356PKK': 'PT. SOLUSI TRANSPORTASI SEMESTA (SOLUSI)',
            'B9201SKK': 'PT. SOLUSI DUNIA EXPEDISI (SDE)',
            'B9201TXX': 'PT. SOLUSI DUNIA EXPEDISI (SDE)',
            'B9400ERR': 'PT. PESONA ABADI LOGISTIK (PAL)'
        };
        if (fleetMap[platClean]) return fleetMap[platClean];

        try {
            const fleets = this.getLocalStore('master_fleets') || [];
            if (!this._fleetVendorMapCache || this._fleetVendorMapLen !== fleets.length) {
                this._fleetVendorMapCache = new Map();
                this._fleetVendorMapLen = fleets.length;
                for (let idx = 0; idx < fleets.length; idx++) {
                    const f = fleets[idx];
                    const fp = String(f.platNomor || f.plat || f.nopol || '').replace(/\s+/g, '').toUpperCase();
                    if (fp && f.vendor && !f.vendor.toUpperCase().includes('JNT') && !f.vendor.toUpperCase().includes('J&T')) {
                        this._fleetVendorMapCache.set(fp, f.vendor);
                    }
                }
            }
            if (this._fleetVendorMapCache.has(platClean)) {
                return this._fleetVendorMapCache.get(platClean);
            }
        } catch (_) { }
        return '';
    },

    formatVendorShort(vStr) {
        if (!vStr) return 'SERYU';
        const v = String(vStr).trim();
        const match = v.match(/\(([^)]+)\)/);
        if (match && match[1]) return match[1].trim();

        const u = v.toUpperCase();
        if (u.includes('SERIKAT') || /\bSERYU\b/.test(u)) return 'SERYU';
        if (u.includes('ASIA PASIFIK') || /\bAPL\b/.test(u)) return 'APL';
        if (u.includes('KENCANA') || /\bKLS\b/.test(u)) return 'KLS';
        if (u.includes('JET TRANSPORT') || /\bJTS\b/.test(u)) return 'JTS';
        if (u.includes('CHIJUN') || u.includes('CHIUN') || u.includes('SMART FREIGHT')) return 'CHIJUN';
        if (u.includes('PESONA') || /\bPAL\b/.test(u)) return 'PAL';
        if (u.includes('ANUGERAH') || /\bAB\b/.test(u)) return 'AB';
        if (u.includes('SOLUSI DUNIA') || /\bSDE\b/.test(u)) return 'SDE';
        if (u.includes('SOLUSI TRANSPORTASI') || /\bPT\.?\s*SOLUSI\b/.test(u) || u === 'SOLUSI') return 'SOLUSI';
        if (u.includes('MEDIA TRANS') || /\bMTI\b/.test(u)) return 'MTI';
        if (/\bREYA\b/.test(u)) return 'REYA';
        if (/\bLNP\b/.test(u)) return 'LNP';
        if (u.includes('FASTRANS')) return 'FASTRANS';

        // Jika custom vendor dari Excel
        const clean = v.replace(/^(PT\.|PT|CV\.|CV|UD\.)\s+/i, '').trim();
        const firstWord = clean.split(/\s+/)[0] || 'VENDOR';
        return firstWord.length <= 10 ? firstWord.toUpperCase() : firstWord.substring(0, 10).toUpperCase();
    },

    /**
     * Ekstraksi Driver & Nomor Telepon Driver secara cerdas.
     */
    extractDriverAndPhone(rawDriverText, explicitPhone = '') {
        let raw = String(rawDriverText || '').trim();
        let phone = String(explicitPhone || '').trim();
        let driver2 = '';
        let driver2Phone = '';

        // Bersihkan sisa tag HTML atau icon yang mungkin tersimpan
        if (raw.includes('<') && raw.includes('>')) {
            const phoneTagMatch = raw.match(/📞\s*([0-9+\s-]{7,})/);
            if (phoneTagMatch && !phone) {
                phone = phoneTagMatch[1].trim();
            }
            const cadTagMatch = raw.match(/Cad:\s*([^(<]+)(?:\(([^)]+)\))?/i);
            if (cadTagMatch && !driver2) {
                driver2 = cadTagMatch[1].trim();
                if (cadTagMatch[2]) driver2Phone = cadTagMatch[2].trim();
            }
            raw = raw.replace(/<[^>]+>/g, ' ').trim();
        }
        raw = raw.replace(/📞/g, '').trim();

        if (phone) {
            phone = phone.replace(/📞/g, '').trim();
            if (/tanpa|tidak ada/i.test(phone)) phone = '';
            const pMatch = phone.match(/(?:(?:\+?62[\s-]?)?0?8[0-9\s-]{7,15}|[0-9]{7,15})/);
            if (pMatch) phone = pMatch[0].trim();
        }

        // Hapus teks penanda tanpa nomor hp agar tidak menghalangi regex parsing
        raw = raw.replace(/\(\s*tanpa\s*(?:no\.?\s*)?(?:hp|telepon|wa|telp)\s*\)/gi, '').trim();
        raw = raw.replace(/\b(?:tanpa\s*(?:no\.?\s*)?(?:hp|telepon|wa|telp)|no\s*hp\s*tidak\s*ada)\b/gi, '').trim();

        if (raw.toLowerCase().includes('cad:') || raw.toLowerCase().includes('cadangan:')) {
            const parts = raw.split(/(?:\/|\n|\b)\s*(?:cad:|cadangan:)\s*/i);
            raw = parts[0].trim();
            if (parts[1]) {
                const d2Parsed = this.extractDriverAndPhone(parts[1], '');
                driver2 = d2Parsed.driver1;
                driver2Phone = d2Parsed.driverPhone;
            }
        }

        // Deteksi pemisah antar dua nama driver (misal: "Muslihin - Saiful", "Bayu / Yoga", "Januri & Joko", "Erwan dan Dani")
        if (!driver2) {
            const splitMatch = raw.match(/^([a-zA-Z\s.']{2,})\s*(?:&|\/|\bdan\b|\s+-\s+)\s*([a-zA-Z\s.']{2,}(?:[\s\d+-]*))$/i);
            if (splitMatch) {
                const p2 = splitMatch[2].trim();
                const p2Digits = p2.replace(/\D/g, '');
                // Pastikan bagian kedua bukan nomor telepon murni
                if (p2Digits.length < 7 || /[a-zA-Z]{3,}/.test(p2)) {
                    raw = splitMatch[1].trim();
                    const d2Parsed = this.extractDriverAndPhone(p2, '');
                    driver2 = d2Parsed.driver1;
                    driver2Phone = d2Parsed.driverPhone;
                }
            }
        }

        if (!phone && raw) {
            // 1. Pola kurung: "Nama (081234567890)" atau "Nama (+62 811-9650-9767)"
            const parenMatch = raw.match(/\(([^)]*(?:\+?62|08|\d{7,})[^)]*)\)/);
            if (parenMatch) {
                phone = parenMatch[1].trim();
                raw = raw.replace(parenMatch[0], '').trim();
            } else {
                // 2. Pemisah titik dua / slash / strip dengan nomor di kanan: "Nama : 0812..." atau "Nama:0812..."
                const sepMatch = raw.match(/^(.*?)\s*[:\/|-]\s*(\+?62[\s\d-]{7,}|08[\s\d-]{7,}|\d{7,})$/);
                if (sepMatch) {
                    raw = sepMatch[1].trim();
                    phone = sepMatch[2].trim();
                } else {
                    // 3. Nomor telepon di akhir kalimat tanpa pemisah: "Wandi +62 811-9650-9767" atau "M Ridwan 083807993276"
                    const endPhoneMatch = raw.match(/^(.*?)\s+((?:\+?62[\s-]?)?0?8[0-9\s-]{7,15}|08\d{8,12}|\+?62\d{9,13}|\d{7,15})$/);
                    if (endPhoneMatch) {
                        raw = endPhoneMatch[1].trim();
                        phone = endPhoneMatch[2].trim();
                    } else {
                        // 4. Nomor telepon di awal kalimat: "081234567890 Budi Santoso"
                        const startPhoneMatch = raw.match(/^((?:\+?62[\s-]?)?0?8[0-9\s-]{7,15}|08\d{8,12})\s+(.*?)$/);
                        if (startPhoneMatch) {
                            phone = startPhoneMatch[1].trim();
                            raw = startPhoneMatch[2].trim();
                        } else {
                            // 5. Pola newline: "12ASDA\n1432342"
                            const newlineParts = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
                            if (newlineParts.length >= 2 && /^[\d+\s-]{7,}$/.test(newlineParts[1])) {
                                raw = newlineParts[0];
                                phone = newlineParts[1];
                            } else {
                                // 6. Fallback cerdas: ekstrak nomor telepon dari posisi manapun dalam string
                                const genMatch = raw.match(/((?:\+?62[\s-]?)?0?8[0-9\s-]{7,15}|\b08\d{8,12}\b|\b\d{9,15}\b)/);
                                if (genMatch) {
                                    phone = genMatch[0].trim();
                                    raw = raw.replace(genMatch[0], '').trim();
                                }
                            }
                        }
                    }
                }
            }
        }

        // Bersihkan sisa karakter pemisah di ujung nama driver
        raw = raw.replace(/^[:\/|\-\s]+|[:\/|\-\s]+$/g, '').trim();

        // Rapikan format spasi pada nomor telepon
        if (phone) {
            phone = phone.replace(/^[:\/|\-\s]+|[:\/|\-\s]+$/g, '').replace(/\s+/g, ' ').trim();
        }

        // Fallback: Jika nomor telepon masih kosong, cari di master_drivers (O(1) Map cache)
        if (!phone && raw && raw !== '-') {
            try {
                const masterDrivers = this.getLocalStore('master_drivers') || [];
                if (!this._driverPhoneMapCache || this._driverPhoneMapLen !== masterDrivers.length) {
                    this._driverPhoneMapCache = new Map();
                    this._driverPhoneMapLen = masterDrivers.length;
                    for (let idx = 0; idx < masterDrivers.length; idx++) {
                        const d = masterDrivers[idx];
                        const mdNama = String(d.nama || d.name || d.driverName || '').toLowerCase().trim();
                        const mdPhone = d.phone || d.noHp || d.telepon || d.noWa || d.whatsapp || '';
                        if (mdNama && mdPhone) this._driverPhoneMapCache.set(mdNama, mdPhone);
                    }
                }
                const cleanDriver = raw.toLowerCase().trim();
                if (this._driverPhoneMapCache.has(cleanDriver)) {
                    phone = this._driverPhoneMapCache.get(cleanDriver);
                }
            } catch (_) { }
        }

        return {
            driver1: raw || '-',
            driverPhone: phone || '',
            driver2: driver2,
            driver2Phone: driver2Phone
        };
    },

    parseDriverAndPhone(rawDriver1, rawPhone1 = '', rawDriver2 = '', rawPhone2 = '') {
        const d1 = this.extractDriverAndPhone(rawDriver1, rawPhone1);
        const d2 = (rawDriver2 || rawPhone2) ? this.extractDriverAndPhone(rawDriver2, rawPhone2) : { driver1: '', driverPhone: '' };
        return {
            name: d1.driver1,
            phone: d1.driverPhone,
            driver1: d1.driver1,
            driverPhone: d1.driverPhone,
            driver2: d2.driver1 === '-' ? '' : (d2.driver1 || d1.driver2 || ''),
            driver2Phone: d2.driverPhone || d1.driver2Phone || ''
        };
    },

    /**
     * Format nomor HP Indonesia standar rapi bertanda hubung:
     * - 082152738262 -> 0821-5273-8262
     * - +62 811-9650-9767 -> 0811-9650-9767
     * - 6281196509767 -> 0811-9650-9767
     * Normalisasi nomor berawalan 628... menjadi 08... agar ringkas, seragam, dan muat di dalam badge sel tabel tanpa overflow.
     */
    formatPhoneNumber(rawPhone) {
        if (!rawPhone || rawPhone === '-') return '';
        let p = String(rawPhone).trim();
        p = p.replace(/📞/g, '').trim();
        let digits = p.replace(/\D/g, '');
        if (!digits) return p;

        // Normalisasi nomor Indonesia yang berawalan 628... menjadi 08...
        if (digits.startsWith('62') && digits.length >= 10) {
            digits = '0' + digits.slice(2);
        }

        if (digits.startsWith('08')) {
            if (digits.length <= 10) {
                return `${digits.slice(0, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}`;
            } else if (digits.length === 11) {
                return `${digits.slice(0, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}`;
            } else if (digits.length >= 12) {
                return `${digits.slice(0, 4)}-${digits.slice(4, 8)}-${digits.slice(8)}`;
            }
        }

        if (digits.length >= 7 && digits.length <= 9) {
            return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
        }

        return p;
    },

    /**
     * Format Driver & Kontak HTML dengan tata letak rapi bertingkat & badge nomor telepon biru/cyan.
     * 100% Real Data: Hanya menampilkan Driver 1, Driver 2 (Cadangan), dan Nomor Telepon asli dari database/Excel
     * tanpa pernah meng-generate nama driver dummy atau nomor telepon dummy.
     */
    formatDriverDisplay(rawDriver, explicitPhone = '', explicitDriver2 = '', explicitDriver2Phone = '') {
        const info = this.extractDriverAndPhone(rawDriver, explicitPhone);
        let d1Name = info.driver1 || '-';
        let d1PhoneRaw = info.driverPhone || '';
        let d2Name = explicitDriver2 || info.driver2 || '';
        let d2PhoneRaw = explicitDriver2Phone || info.driver2Phone || '';

        if (!d2Name || d2Name === '-' || /^(belum|kosong|null|undefined|none|tidak ada)$/i.test(String(d2Name).trim())) {
            d2Name = '';
        }
        if (!d1PhoneRaw || d1PhoneRaw === '-' || /^(belum|kosong|null|undefined|none|tidak ada)$/i.test(String(d1PhoneRaw).trim())) {
            d1PhoneRaw = '';
        }
        if (!d2PhoneRaw || d2PhoneRaw === '-' || /^(belum|kosong|null|undefined|none|tidak ada)$/i.test(String(d2PhoneRaw).trim())) {
            d2PhoneRaw = '';
        }

        const d1PhoneFormatted = d1PhoneRaw ? this.formatPhoneNumber(d1PhoneRaw) : '';
        const d2PhoneFormatted = d2PhoneRaw ? this.formatPhoneNumber(d2PhoneRaw) : '';

        const esc = (s) => (typeof jntEscapeHtml === 'function')
            ? jntEscapeHtml(s)
            : String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

        const safeD1 = esc(d1Name);
        const safeD1Phone = esc(d1PhoneFormatted);
        const telLink1 = d1PhoneRaw.replace(/[^\d+]/g, '');
        const safeD2 = esc(d2Name);
        const safeD2Phone = esc(d2PhoneFormatted);
        const telLink2 = d2PhoneRaw.replace(/[^\d+]/g, '');

        let html = `<div class="sh-driver-cell">`;
        html += `<div class="sh-driver-primary-row">`;
        html += `<span class="sh-driver-name" title="Driver 1: ${safeD1}">${safeD1}</span>`;
        if (safeD1Phone && telLink1) {
            html += `<a href="tel:${telLink1}" class="sh-driver-phone" title="Hubungi Driver 1: ${safeD1}"><span class="phone-icon">📞</span><span>${safeD1Phone}</span></a>`;
        }
        html += `</div>`;

        if (safeD2) {
            html += `<div class="sh-driver-d2-row">`;
            html += `<span class="sh-driver-cad" title="Driver 2 (Cadangan): ${safeD2}">Cad: <strong>${safeD2}</strong></span>`;
            if (safeD2Phone && telLink2) {
                html += `<a href="tel:${telLink2}" class="sh-driver-phone sh-driver-phone-cad" title="Hubungi Driver 2: ${safeD2}"><span class="phone-icon">📞</span><span>${safeD2Phone}</span></a>`;
            }
            html += `</div>`;
        }
        html += `</div>`;
        return html;
    },

    resolveTripVendor(item) {
        if (!item) return 'PT. SERIKAT HANTAR EKSPEDISI (SERYU)';
        const candidateVendor = item.vendor || item.namaVendor || '';
        return this.normalizeVendorName(candidateVendor, item.platNomor);
    },

    /**
     * Format Rute & TLC Singkat Standar J&T Express:
     * - formattedTLC: "<KODE_3_HURUF> <JENIS_ARMADA>" (contoh: "TKG FUSO", "SRG FUSO", "SRG CDD")
     * - ruteName: "<NAMA_KOTA_SINGKAT>" (contoh: "LAMPUNG", "SEMARANG", "SERANG")
     */
    formatRuteAndTLC(item) {
        if (!item) return { ruteName: '-', formattedTLC: '-', fleetType: 'FUSO', cityCode: 'SEG' };

        const JNT_CITY_MAP = {
            'SEG': 'SERANG', 'TKG': 'LAMPUNG', 'SRG': 'SEMARANG', 'BDO': 'BANDUNG',
            'BDG': 'BANDUNG', 'PLM': 'PALEMBANG', 'SOC': 'SOLO', 'JOG': 'YOGYAKARTA',
            'PMH': 'PRABUMULIH', 'SUB': 'SURABAYA', 'BKS': 'BENGKULU', 'DJB': 'JAMBI',
            'LLG': 'LUBUKLINGGAU', 'PKU': 'PEKANBARU', 'PDG': 'PADANG', 'RPT': 'RANTAUPRAPAT',
            'MES': 'MEDAN', 'BTJ': 'ACEH', 'GSK': 'GRESIK', 'TGR': 'TANGERANG',
            'DPK': 'DEPOK', 'BGR': 'BOGOR', 'BKI': 'BEKASI', 'CKR': 'CIKARANG',
            'JAT': 'JAT', 'SMI': 'SUKABUMI', 'TSK': 'TASIKMALAYA', 'TSM': 'TASIKMALAYA',
            'CRN': 'CIREBON', 'CBN': 'CIREBON', 'CKP': 'CIKAMPEK', 'PTI': 'PATI',
            'PWO': 'PURWOKERTO', 'PWT': 'PURWOKERTO', 'MDN': 'MADIUN', 'KDR': 'KEDIRI',
            'MLG': 'MALANG', 'TGL': 'TEGAL', 'BAL': 'BALARAJA', 'DPS': 'BALI',
            'WRG': 'WARINGIN', 'SDP': 'SDP', 'JBR': 'JEMBER', 'MDR': 'MADURA',
            'PRO': 'PROBOLINGGO', 'LMG': 'LAMONGAN', 'BTN': 'BANTEN', 'CIM': 'CIMAHI',
            'CLP': 'CILACAP', 'JKS': 'JKS', 'JRT': 'JRT'
        };

        const JNT_NAME_MAP = {
            'SERANG': 'SEG', 'LAMPUNG': 'TKG', 'SEMARANG': 'SRG', 'BANDUNG': 'BDO',
            'PALEMBANG': 'PLM', 'SOLO': 'SOC', 'SURAKARTA': 'SOC', 'YOGYAKARTA': 'JOG',
            'JOGJA': 'JOG', 'YOGYA': 'JOG', 'PRABUMULIH': 'PMH', 'SURABAYA': 'SUB',
            'BENGKULU': 'BKS', 'JAMBI': 'DJB', 'LUBUKLINGGAU': 'LLG', 'PEKANBARU': 'PKU',
            'PADANG': 'PDG', 'RANTAUPRAPAT': 'RPT', 'MEDAN': 'MES', 'ACEH': 'BTJ',
            'GRESIK': 'GSK', 'TANGERANG': 'TGR', 'DEPOK': 'DPK', 'BOGOR': 'BGR',
            'BEKASI': 'BKI', 'CIKARANG': 'CKR', 'JAT': 'JAT', 'SUKABUMI': 'SMI',
            'TASIKMALAYA': 'TSK', 'TASIK': 'TSK', 'CIREBON': 'CRN', 'CIKAMPEK': 'CKP',
            'PATI': 'PTI', 'PURWOKERTO': 'PWO', 'MADIUN': 'MDN', 'KEDIRI': 'KDR',
            'MALANG': 'MLG', 'TEGAL': 'TGL', 'BALARAJA': 'BAL', 'BALI': 'DPS',
            'DENPASAR': 'DPS', 'WARINGIN': 'WRG', 'SDP': 'SDP', 'JEMBER': 'JBR',
            'MADURA': 'MDR', 'PROBOLINGGO': 'PRO', 'LAMONGAN': 'LMG', 'BANTEN': 'BTN',
            'CIMAHI': 'CIM', 'CILACAP': 'CLP', 'JKS': 'JKS', 'JRT': 'JRT'
        };

        const rawCombined = [
            item.trip || '', item.namaRute || '', item.rute || '', item.tlc || '', item.layanan || ''
        ].join(' ').toUpperCase();
        const rawJenis = [
            item.jenisMobil || '', item.jenisArmada || '', item.tipeKendaraan || '', item.tripType || '', rawCombined
        ].join(' ').toUpperCase();

        let fleetType = 'FUSO';
        if (rawJenis.includes('G MAX') || rawJenis.includes('GMAX') || rawJenis.includes('GRAN MAX')) {
            fleetType = 'G MAX';
        } else if (rawJenis.includes('KONTAINER') || rawJenis.includes('CONTAINER')) {
            // KONTAINER digabung ke FUSO (misal TKG KONTAINER -> TKG FUSO)
            fleetType = 'FUSO';
        } else if (rawJenis.includes('CDD') || rawJenis.includes('ENGKEL') || rawJenis.includes('BOX') || rawJenis.includes('SMALL')) {
            fleetType = 'CDD';
        }

        let cityCode = '';
        let ruteName = '';

        for (const [cityName, code] of Object.entries(JNT_NAME_MAP)) {
            if (rawCombined.includes(cityName)) {
                cityCode = code;
                ruteName = JNT_CITY_MAP[code] || cityName;
                break;
            }
        }

        if (!ruteName) {
            const words = rawCombined.split(/[\s\-_/\\,().]+/).filter(Boolean);
            for (const w of words) {
                if (JNT_CITY_MAP[w]) {
                    cityCode = w === 'BDG' ? 'BDO' : w;
                    ruteName = JNT_CITY_MAP[w];
                    break;
                }
            }
        }

        if (!ruteName) {
            const rawRute = String(item.trip || item.namaRute || item.rute || '').trim();
            if (rawRute.includes('-')) {
                const parts = rawRute.split('-').map(p => p.trim());
                const dest = parts[parts.length - 1].toUpperCase();
                const cleanDest = dest.replace(/\b(CDD|FUSO|KONTAINER)\b/g, '').trim();
                if (cleanDest) {
                    ruteName = JNT_CITY_MAP[cleanDest] || cleanDest;
                    cityCode = JNT_NAME_MAP[ruteName] || cleanDest.substring(0, 3);
                }
            }
        }

        if (!ruteName) {
            const rawRute = String(item.trip || item.namaRute || item.rute || item.tlc || '').toUpperCase().trim();
            const clean = rawRute.replace(/\b(CDD|FUSO|KONTAINER|JAKARTA|JKT|JKT999)\b/g, '').replace(/[\-\s()]+/g, ' ').trim();
            if (clean.length > 0) {
                const firstTok = clean.split(' ')[0];
                cityCode = JNT_NAME_MAP[firstTok] || firstTok.substring(0, 3);
                ruteName = JNT_CITY_MAP[cityCode] || firstTok;
            } else {
                cityCode = 'SEG';
                ruteName = 'SERANG';
            }
        }

        ruteName = ruteName.replace(/\b(CDD|FUSO|KONTAINER)\b/g, '').trim();
        if (JNT_CITY_MAP[ruteName]) {
            cityCode = ruteName === 'BDG' ? 'BDO' : ruteName;
            ruteName = JNT_CITY_MAP[ruteName];
        }
        if (!cityCode && JNT_NAME_MAP[ruteName]) {
            cityCode = JNT_NAME_MAP[ruteName];
        }
        if (!cityCode) {
            cityCode = ruteName.substring(0, 3).toUpperCase();
        }

        let formattedTLC = `${cityCode} ${fleetType}`;
        const existingTLC = String(item.tlc || '').toUpperCase().trim().replace(/\b(KONTAINER|CONTAINER)\b/g, 'FUSO');
        if (existingTLC.includes('CDD') || existingTLC.includes('FUSO') || existingTLC.includes('G MAX')) {
            const cleanTlcWord = existingTLC.split(/[\s\-_]+/)[0];
            if (JNT_CITY_MAP[cleanTlcWord] || JNT_NAME_MAP[cleanTlcWord]) {
                formattedTLC = existingTLC;
            }
        }

        return { ruteName, formattedTLC, fleetType, cityCode };
    },

    normalizeKontainerToFuso(val) {
        if (!val) return '';
        return String(val).replace(/\b(KONTAINER|CONTAINER)\b/gi, 'FUSO').replace(/\s+/g, ' ').trim();
    },

    /**
     * Konversi string durasi "HH:MM" (misal "5:30", "19:40", "142:00") menjadi jam desimal (misal 5.5, 19.6667, 142).
     */
    parseDurationHHMMToHours(val) {
        if (val === null || val === undefined || val === '') return NaN;
        if (typeof val === 'number') return isNaN(val) ? NaN : val;
        const s = String(val).trim();
        if (!s) return NaN;
        const hm = s.match(/^(\d{1,3}):(\d{1,2})(?::\d{1,2})?$/);
        if (hm) {
            const h = parseInt(hm[1], 10);
            const m = parseInt(hm[2], 10);
            if (!isNaN(h) && !isNaN(m) && m >= 0 && m < 60) {
                return Number((h + m / 60).toFixed(4));
            }
        }
        const num = parseFloat(s.replace(',', '.'));
        return isNaN(num) ? NaN : num;
    },

    /**
     * Konversi jam desimal (misal 5.5, 19.6667) menjadi string "H:MM" (misal "5:30", "19:40").
     */
    formatHoursToHHMM(hours) {
        const hVal = parseFloat(hours);
        if (isNaN(hVal) || hVal < 0) return '0:00';
        const totalMin = Math.round(hVal * 60);
        const h = Math.floor(totalMin / 60);
        const m = totalMin % 60;
        return `${h}:${String(m).padStart(2, '0')}`;
    },

    /**
     * Katalog Default Estimasi Waktu Sampai Resmi J&T Express (95 Rute Standar Operasional).
     * Setiap entri: { tlc, code, outbound, return, roundtrip, spareMinutes }
     */
    getDefaultRouteSLACatalog() {
        const rows = [
            ['BANDUNG', 'BDO CDD', '5:30', '5:30', '11:00'],
            ['BANDUNG', 'BDO FUSO', '5:30', '5:30', '11:00'],
            ['LAMPUNG', 'TKG FUSO', '13:30', '13:30', '27:00'],
            ['LAMPUNG', 'TKG CDD', '11:00', '11:00', '22:00'],
            ['SEMARANG', 'SRG CDD', '12:30', '12:30', '25:00'],
            ['SEMARANG', 'SRG FUSO', '14:00', '14:00', '28:00'],
            ['PALEMBANG', 'PLM CDD', '19:40', '19:40', '39:20'],
            ['PALEMBANG', 'PLM FUSO', '19:40', '19:40', '39:20'],
            ['SOLO', 'SOC CDD', '15:30', '15:30', '31:00'],
            ['SOLO', 'SOC FUSO', '15:30', '15:30', '31:00'],
            ['YOGYAKARTA', 'JOG CDD', '16:00', '16:00', '32:00'],
            ['YOGYAKARTA', 'JOG FUSO', '20:00', '20:00', '40:00'],
            ['PRABUMULIH', 'PMH CDD', '21:00', '21:00', '42:00'],
            ['PRABUMULIH', 'PMH FUSO', '21:00', '21:00', '42:00'],
            ['SURABAYA', 'SUB CDD', '19:00', '19:00', '38:00'],
            ['SURABAYA', 'SUB FUSO', '19:00', '19:00', '38:00'],
            ['BENGKULU', 'BKS CDD', '44:00', '44:00', '88:00'],
            ['BENGKULU', 'BKS FUSO', '44:00', '44:00', '88:00'],
            ['JAMBI', 'DJB CDD', '21:00', '21:00', '42:00'],
            ['JAMBI', 'DJB FUSO', '33:00', '33:00', '66:00'],
            ['LUBUKLINGGAU', 'LLG CDD', '23:00', '23:00', '46:00'],
            ['LUBUKLINGGAU', 'LLG FUSO', '23:00', '23:00', '46:00'],
            ['PEKANBARU', 'PKU CDD', '54:00', '54:00', '108:00'],
            ['PEKANBARU', 'PKU FUSO', '54:00', '54:00', '108:00'],
            ['PADANG', 'PDG CDD', '49:00', '49:00', '98:00'],
            ['PADANG', 'PDG FUSO', '49:00', '49:00', '98:00'],
            ['RANTAUPRAPAT', 'RPT CDD', '48:00', '48:00', '96:00'],
            ['RANTAUPRAPAT', 'RPT FUSO', '50:00', '50:00', '100:00'],
            ['MEDAN', 'MES CDD', '71:00', '71:00', '142:00'],
            ['MEDAN', 'MES FUSO', '71:00', '71:00', '142:00'],
            ['ACEH', 'BTJ CDD', '62:00', '62:00', '124:00'],
            ['ACEH', 'BTJ FUSO', '63:00', '63:00', '126:00'],
            ['GRESIK', 'GSK CDD', '19:00', '19:00', '38:00'],
            ['GRESIK', 'GSK FUSO', '19:00', '19:00', '38:00'],
            ['TANGERANG', 'TGR CDD', '0:30', '0:30', '1:00'],
            ['TANGERANG', 'TGR FUSO', '0:30', '0:30', '1:00'],
            ['DEPOK', 'DPK CDD', '2:00', '2:00', '4:00'],
            ['DEPOK', 'DPK FUSO', '2:00', '2:00', '4:00'],
            ['BOGOR', 'BGR CDD', '2:00', '2:00', '4:00'],
            ['BOGOR', 'BGR FUSO', '2:30', '2:30', '5:00'],
            ['BEKASI', 'BKI FUSO', '2:00', '2:00', '4:00'],
            ['BEKASI', 'BKI CDD', '2:00', '2:00', '4:00'],
            ['CIKARANG', 'CKR CDD', '2:50', '2:50', '5:40'],
            ['CIKARANG', 'CKR FUSO', '2:50', '2:50', '5:40'],
            ['SERANG', 'SEG CDD', '1:30', '1:30', '3:00'],
            ['SERANG', 'SEG FUSO', '1:30', '1:30', '3:00'],
            ['JAT', 'JAT CDD', '1:30', '1:30', '3:00'],
            ['JAT', 'JAT FUSO', '1:30', '1:30', '3:00'],
            ['SUKABUMI', 'SMI CDD', '6:00', '6:00', '12:00'],
            ['SUKABUMI', 'SMI FUSO', '6:00', '6:00', '12:00'],
            ['TASIKMALAYA', 'TSK CDD', '10:00', '10:00', '20:00'],
            ['TASIKMALAYA', 'TSK FUSO', '10:00', '10:00', '20:00'],
            ['CIREBON', 'CRN CDD', '8:30', '8:30', '17:00'],
            ['CIREBON', 'CRN FUSO', '8:30', '8:30', '17:00'],
            ['CIKAMPEK', 'CKP CDD', '4:30', '4:30', '9:00'],
            ['CIKAMPEK', 'CKP FUSO', '4:30', '4:30', '9:00'],
            ['PATI', 'PTI CDD', '14:00', '14:00', '28:00'],
            ['PATI', 'PTI FUSO', '14:00', '14:00', '28:00'],
            ['PURWOKERTO', 'PWO CDD', '12:30', '12:30', '25:00'],
            ['PURWOKERTO', 'PWO FUSO', '12:30', '12:30', '25:00'],
            ['MADIUN', 'MDN CDD', '20:00', '20:00', '40:00'],
            ['MADIUN', 'MDN FUSO', '20:00', '20:00', '40:00'],
            ['KEDIRI', 'KDR CDD', '14:00', '14:00', '28:00'],
            ['KEDIRI', 'KDR FUSO', '16:00', '16:00', '32:00'],
            ['MALANG', 'MLG CDD', '21:00', '21:00', '42:00'],
            ['MALANG', 'MLG FUSO', '21:00', '21:00', '42:00'],
            ['TEGAL', 'TGL CDD', '9:00', '9:00', '18:00'],
            ['TEGAL', 'TGL FUSO', '9:00', '9:00', '18:00'],
            ['BALARAJA', 'BAL CDD', '1:30', '1:30', '3:00'],
            ['DENPASAR', 'DPS CDD', '40:00', '40:00', '80:00'],
            ['DENPASAR', 'DPS FUSO', '43:00', '43:00', '86:00'],
            ['WARINGIN', 'WRG CDD', '1:00', '1:00', '2:00'],
            ['WARINGIN', 'WRG FUSO', '1:30', '1:30', '3:00'],
            ['WARINGIN', 'WRG G MAX', '0:30', '0:30', '1:00'],
            ['SDP', 'SDP CDD', '1:30', '1:30', '3:00'],
            ['SDP', 'SDP FUSO', '1:30', '1:30', '3:00'],
            ['JKS', 'JKS FUSO', '1:30', '1:30', '3:00'],
            ['JRT', 'JRT CDD', '1:30', '1:30', '3:00'],
            ['JRT', 'JRT FUSO', '1:30', '1:30', '3:00'],
            ['JEMBER', 'JBR CDD', '29:00', '29:00', '58:00'],
            ['JEMBER', 'JBR FUSO', '29:00', '29:00', '58:00'],
            ['MADURA', 'MDR CDD', '20:00', '20:00', '40:00'],
            ['MADURA', 'MDR FUSO', '20:00', '20:00', '40:00'],
            ['PROBOLINGGO', 'PRO CDD', '22:00', '22:00', '44:00'],
            ['LAMONGAN', 'LMG CDD', '19:30', '19:30', '39:00'],
            ['BANTEN', 'BTN FUSO', '3:00', '3:00', '6:00'],
            ['BANTEN', 'BTN CDD', '2:30', '2:30', '5:00'],
            ['CIMAHI', 'CIM CDD', '4:30', '4:30', '9:00'],
            ['CIMAHI', 'CIM FUSO', '5:30', '5:30', '11:00'],
            ['CILACAP', 'CLP CDD', '14:30', '14:30', '29:00'],
            ['CILACAP', 'CLP FUSO', '14:30', '14:30', '29:00']
        ];
        return rows.map(([tlc, code, outStr, retStr, rtStr]) => ({
            tlc,
            code,
            outbound: outStr,
            return: retStr,
            roundtrip: rtStr,
            spareMinutes: 0,
            isDefault: true
        }));
    },

    _ROUTE_SLA_STORAGE_KEY: 'jnt_route_sla_overrides_v1',

    getRouteSLAOverridesMap() {
        const map = {};
        // 1. Baca dari localStorage overrides (0ms instant load di semua halaman)
        try {
            if (typeof localStorage !== 'undefined') {
                const raw = localStorage.getItem(this._ROUTE_SLA_STORAGE_KEY);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (parsed && typeof parsed === 'object') {
                        Object.entries(parsed).forEach(([rawKey, val]) => {
                            if (!val || typeof val !== 'object') return;
                            if (rawKey === this._ROUTE_SLA_AGGREGATE_DOC_ID || val._isRouteSlaAggregate) return;
                            const normCode = this.normalizeKontainerToFuso(String(val.code || rawKey || '').toUpperCase().trim());
                            if (!normCode || normCode === this._ROUTE_SLA_AGGREGATE_DOC_ID) return;
                            map[normCode] = { ...val, code: normCode };
                        });
                    }
                }
            }
        } catch (_) { }

        // 2. Gabungkan dengan dokumen kustom di master_trips (SSOT Firestore) — bandingkan updatedAt agar data terbaru selalu menang
        try {
            const masterTrips = this.getLocalStore('master_trips') || [];
            masterTrips.forEach(doc => {
                if (!doc || !doc._isCustomSlaConfig) return;
                const code = this.normalizeKontainerToFuso(String(doc.code || doc.id || '').toUpperCase().trim());
                if (!code) return;
                const existingLocal = map[code];
                const localTs = existingLocal && existingLocal.updatedAt ? Date.parse(existingLocal.updatedAt) : 0;
                const docTs = doc.updatedAt ? Date.parse(doc.updatedAt) : 0;
                if (existingLocal && localTs > docTs && docTs > 0) {
                    return; // Pertahankan nilai localStorage yang lebih baru
                }
                map[code] = {
                    tlc: String(doc.tlc || doc.rute || code.split(' ')[0] || '').toUpperCase().trim(),
                    code,
                    outbound: doc.outboundHHMM || this.formatHoursToHHMM(doc.targetSLAOutboundHours),
                    return: doc.returnHHMM || this.formatHoursToHHMM(doc.targetSLAReturnHours ?? doc.targetSLAOutboundHours),
                    roundtrip: doc.roundtripHHMM || this.formatHoursToHHMM(doc.targetSLARoundtripHours ?? ((doc.targetSLAOutboundHours || 0) * 2)),
                    spareMinutes: Number(doc.spareMinutes) || 0,
                    effectiveFrom: doc.effectiveFrom || '',
                    slaHistory: Array.isArray(doc.slaHistory) ? doc.slaHistory : [],
                    isCustom: true,
                    updatedAt: doc.updatedAt || ''
                };
            });
        } catch (_) { }

        return map;
    },

    _ROUTE_SLA_SYNC_TS_KEY: 'jnt_route_sla_synced_at_v1',
    _ROUTE_SLA_AGGREGATE_DOC_ID: '__route_sla_overrides_snapshot__',
    _routeSlaRealtimeUnsub: null,

    _normalizeRouteSLAOverridesMap(rawMap) {
        const clean = {};
        if (!rawMap || typeof rawMap !== 'object') return clean;
        Object.entries(rawMap).forEach(([rawKey, val]) => {
            if (!val || typeof val !== 'object') return;
            if (rawKey === this._ROUTE_SLA_AGGREGATE_DOC_ID || val._isRouteSlaAggregate) return;
            const code = this.normalizeKontainerToFuso(String(val.code || rawKey || '').toUpperCase().trim());
            if (!code || code === this._ROUTE_SLA_AGGREGATE_DOC_ID) return;
            clean[code] = {
                tlc: String(val.tlc || code.split(' ')[0] || '').toUpperCase().trim(),
                code,
                outbound: val.outbound || val.outboundHHMM || this.formatHoursToHHMM(val.targetSLAOutboundHours),
                return: val.return || val.returnHHMM || val.outbound || this.formatHoursToHHMM(val.targetSLAReturnHours ?? val.targetSLAOutboundHours),
                roundtrip: val.roundtrip || val.roundtripHHMM || this.formatHoursToHHMM(val.targetSLARoundtripHours ?? ((val.targetSLAOutboundHours || 0) * 2)),
                spareMinutes: Number(val.spareMinutes) || 0,
                effectiveFrom: val.effectiveFrom || '',
                slaHistory: Array.isArray(val.slaHistory) ? val.slaHistory : [],
                isCustom: true,
                updatedAt: val.updatedAt || ''
            };
        });
        return clean;
    },

    _applyAuthoritativeRouteSLAOverrides(nextOverridesMap, meta = {}) {
        const cleanNext = this._normalizeRouteSLAOverridesMap(nextOverridesMap);
        let prevRaw = '{}';
        try {
            if (typeof localStorage !== 'undefined') {
                prevRaw = localStorage.getItem(this._ROUTE_SLA_STORAGE_KEY) || '{}';
            }
        } catch (_) { }
        const nextRaw = JSON.stringify(cleanNext);
        const changed = prevRaw !== nextRaw;
        this._persistRouteSLAOverridesMap(cleanNext);
        if (changed && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
            window.dispatchEvent(new CustomEvent('jnt_route_sla_updated', { detail: { ...meta, count: Object.keys(cleanNext).length } }));
            window.dispatchEvent(new CustomEvent('jnt_data_updated', { detail: { collection: 'master_trips' } }));
        }
        return changed;
    },

    /**
     * ⚡ REAL-TIME 1-DOC ROUTE SLA SYNC (Lintas Akun & Lintas Komputer < 1 Detik, Cuma 1 Read!)
     * Mendengarkan 1 dokumen agregat `master_trips/__route_sla_overrides_snapshot__` (bukan 91 dokumen)
     * sehingga perubahan atau reset Estimasi SLA oleh Admin langsung tersinkron ke semua akun & perangkat
     * tanpa menunggu jeda 15 menit dan tanpa membebani kuota Firestore.
     */
    subscribeRouteSLAOverridesRealtime() {
        if (typeof window === 'undefined' || !window.db) return null;
        if (this._routeSlaRealtimeUnsub) return this._routeSlaRealtimeUnsub;

        let activeUnsub = null;
        let authUnsub = null;
        let fallbackTriggered = false;

        const attach = () => {
            if (!window.db || activeUnsub) return;
            try {
                activeUnsub = window.db.collection('master_trips').doc(this._ROUTE_SLA_AGGREGATE_DOC_ID).onSnapshot((snap) => {
                    if (snap && snap.exists) {
                        const data = snap.data() || {};
                        const overrides = (data.overrides && typeof data.overrides === 'object') ? data.overrides : {};
                        this._applyAuthoritativeRouteSLAOverrides(overrides, { fromCloudRealtime: true, version: data.version || 0 });
                    } else if (!fallbackTriggered) {
                        fallbackTriggered = true;
                        this.syncRouteSLAOverridesFromCloud(false).catch(() => { });
                    }
                }, (err) => {
                    console.debug('[ROUTE SLA REALTIME] Snapshot notice:', err.code || err.message);
                });
            } catch (e) {
                console.debug('[ROUTE SLA REALTIME] Attach notice:', e.message);
            }
        };

        if (window.auth && !window.auth.currentUser) {
            let started = false;
            const startOnce = () => {
                if (started) return;
                started = true;
                if (typeof authUnsub === 'function') { try { authUnsub(); } catch (_) { } authUnsub = null; }
                attach();
            };
            authUnsub = window.auth.onAuthStateChanged((u) => {
                if (u && !u.isAnonymous) startOnce();
            });
            setTimeout(startOnce, 2500);
        } else {
            attach();
        }

        const cleanup = () => {
            if (typeof activeUnsub === 'function') { try { activeUnsub(); } catch (_) { } activeUnsub = null; }
            if (typeof authUnsub === 'function') { try { authUnsub(); } catch (_) { } authUnsub = null; }
            if (this._routeSlaRealtimeUnsub === cleanup) this._routeSlaRealtimeUnsub = null;
        };
        this._routeSlaRealtimeUnsub = cleanup;
        if (typeof window.addEventListener === 'function') {
            window.addEventListener('pagehide', cleanup, { once: true });
            window.addEventListener('beforeunload', cleanup, { once: true });
        }
        return cleanup;
    },

    /**
     * ⚡ KUOTA OPTIMIZATION: Prioritaskan 1x .get() dokumen agregat `__route_sla_overrides_snapshot__`
     * (1 Read saja, mencakup edit & reset!), fallback ke query legacy `_isCustomSlaConfig` jika dokumen agregat belum ada.
     */
    async syncRouteSLAOverridesFromCloud(force = false) {
        if (!window.db) return false;
        const TTL_MS = 15 * 60 * 1000;
        try {
            if (!force && typeof localStorage !== 'undefined') {
                const lastSync = Number(localStorage.getItem(this._ROUTE_SLA_SYNC_TS_KEY) || '0');
                if (lastSync > 0 && (Date.now() - lastSync) < TTL_MS) {
                    return false;
                }
            }
        } catch (_) { }

        try {
            const aggSnap = await window.db.collection('master_trips').doc(this._ROUTE_SLA_AGGREGATE_DOC_ID).get();
            if (aggSnap && aggSnap.exists) {
                const data = aggSnap.data() || {};
                const overrides = (data.overrides && typeof data.overrides === 'object') ? data.overrides : {};
                return this._applyAuthoritativeRouteSLAOverrides(overrides, { fromCloudSync: true, version: data.version || 0 });
            }

            const snap = await window.db.collection('master_trips').where('_isCustomSlaConfig', '==', true).get();
            const mergedOverrides = this.getRouteSLAOverridesMap();
            let changed = false;
            const cloudDocs = [];
            snap.forEach(d => {
                if (d.id === this._ROUTE_SLA_AGGREGATE_DOC_ID) return;
                const doc = { id: d.id, ...d.data() };
                if (doc._isRouteSlaAggregate) return;
                cloudDocs.push(doc);
                const code = this.normalizeKontainerToFuso(String(doc.code || doc.id || '').toUpperCase().trim());
                if (!code) return;
                const existing = mergedOverrides[code];
                const localTs = existing && existing.updatedAt ? Date.parse(existing.updatedAt) : 0;
                const docTs = doc.updatedAt ? Date.parse(doc.updatedAt) : 0;
                if (existing && localTs > docTs && docTs > 0) return;

                const nextVal = {
                    tlc: String(doc.tlc || doc.rute || code.split(' ')[0] || '').toUpperCase().trim(),
                    code,
                    outbound: doc.outboundHHMM || this.formatHoursToHHMM(doc.targetSLAOutboundHours),
                    return: doc.returnHHMM || this.formatHoursToHHMM(doc.targetSLAReturnHours ?? doc.targetSLAOutboundHours),
                    roundtrip: doc.roundtripHHMM || this.formatHoursToHHMM(doc.targetSLARoundtripHours ?? ((doc.targetSLAOutboundHours || 0) * 2)),
                    spareMinutes: Number(doc.spareMinutes) || 0,
                    effectiveFrom: doc.effectiveFrom || '',
                    slaHistory: Array.isArray(doc.slaHistory) ? doc.slaHistory : [],
                    isCustom: true,
                    updatedAt: doc.updatedAt || ''
                };
                if (JSON.stringify(existing || {}) !== JSON.stringify(nextVal)) {
                    mergedOverrides[code] = nextVal;
                    changed = true;
                }
            });

            if (changed) {
                this._persistRouteSLAOverridesMap(mergedOverrides);
            }
            try {
                if (typeof localStorage !== 'undefined') {
                    localStorage.setItem(this._ROUTE_SLA_SYNC_TS_KEY, String(Date.now()));
                }
            } catch (_) { }

            if (changed && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
                window.dispatchEvent(new CustomEvent('jnt_route_sla_updated', { detail: { fromCloudSync: true, count: cloudDocs.length } }));
                window.dispatchEvent(new CustomEvent('jnt_data_updated', { detail: { collection: 'master_trips' } }));
            }
            return changed;
        } catch (err) {
            console.debug('[ROUTE SLA SYNC] Notice:', err.message);
            return false;
        }
    },

    _persistRouteSLAOverridesMap(overridesMap) {
        try {
            if (typeof localStorage !== 'undefined') {
                localStorage.setItem(this._ROUTE_SLA_STORAGE_KEY, JSON.stringify(overridesMap || {}));
                localStorage.setItem(this._ROUTE_SLA_SYNC_TS_KEY, String(Date.now()));
            }
        } catch (_) { }
    },

    /**
     * Mengembalikan daftar lengkap rute SLA (Default + Override/Spare Waktu tersimpan + Rute Kustom Baru)
     */
    getEffectiveRouteSLACatalog() {
        const defaults = this.getDefaultRouteSLACatalog();
        const overrides = this.getRouteSLAOverridesMap();
        const seen = new Set();
        const result = [];

        defaults.forEach(def => {
            const k = def.code.toUpperCase();
            seen.add(k);
            const ov = overrides[k];
            if (ov) {
                result.push({
                    ...def,
                    tlc: ov.tlc || def.tlc,
                    outbound: ov.outbound || def.outbound,
                    return: ov.return || def.return,
                    roundtrip: ov.roundtrip || def.roundtrip,
                    spareMinutes: Number(ov.spareMinutes) || 0,
                    effectiveFrom: ov.effectiveFrom || '',
                    slaHistory: Array.isArray(ov.slaHistory) ? ov.slaHistory : [],
                    updatedAt: ov.updatedAt || '',
                    isCustom: true,
                    defaultOutbound: def.outbound,
                    defaultReturn: def.return,
                    defaultRoundtrip: def.roundtrip
                });
            } else {
                result.push({
                    ...def,
                    effectiveFrom: '',
                    slaHistory: [],
                    updatedAt: '',
                    isCustom: false,
                    defaultOutbound: def.outbound,
                    defaultReturn: def.return,
                    defaultRoundtrip: def.roundtrip
                });
            }
        });

        // Tambahkan rute kustom baru yang dibuat user di Pengaturan
        Object.values(overrides).forEach(ov => {
            if (!ov || !ov.code) return;
            const k = String(ov.code).toUpperCase().trim();
            if (seen.has(k)) return;
            seen.add(k);
            result.push({
                tlc: String(ov.tlc || k.split(' ')[0]).toUpperCase(),
                code: k,
                outbound: ov.outbound || '16:00',
                return: ov.return || ov.outbound || '16:00',
                roundtrip: ov.roundtrip || '32:00',
                spareMinutes: Number(ov.spareMinutes) || 0,
                effectiveFrom: ov.effectiveFrom || '',
                slaHistory: Array.isArray(ov.slaHistory) ? ov.slaHistory : [],
                updatedAt: ov.updatedAt || '',
                isDefault: false,
                isCustom: true,
                defaultOutbound: ov.outbound || '16:00',
                defaultReturn: ov.return || ov.outbound || '16:00',
                defaultRoundtrip: ov.roundtrip || '32:00'
            });
        });

        return result;
    },

    _getTodayYMDWIB() {
        try {
            const parts = new Intl.DateTimeFormat('en-CA', {
                timeZone: 'Asia/Jakarta',
                year: 'numeric',
                month: '2-digit',
                day: '2-digit'
            }).formatToParts(new Date());
            const y = parts.find(p => p.type === 'year')?.value;
            const m = parts.find(p => p.type === 'month')?.value;
            const d = parts.find(p => p.type === 'day')?.value;
            if (y && m && d) return `${y}-${m}-${d}`;
        } catch (_) { }
        const now = new Date();
        const pad = n => String(n).padStart(2, '0');
        return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    },

    _dateToYMD(d) {
        if (!d || !(d instanceof Date) || isNaN(d.getTime())) return '';
        const pad = n => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    },

    _normalizeYMD(val) {
        if (!val) return '';
        const s = String(val).trim();
        const mIso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (mIso) return `${mIso[1]}-${mIso[2]}-${mIso[3]}`;
        const parsed = this.parseStandardDate ? this.parseStandardDate(s) : new Date(s);
        return this._dateToYMD(parsed);
    },

    _isTripArrivedForSLA(item, mode = 'outbound') {
        if (!item) return false;
        const placeholderRe = /^(kosong|belum|nihil|onroad|on\s*road|-|—|null|undefined|n\/a)$/i;
        const arrVal = mode === 'return'
            ? (item.jamSampaiJKT999 || item.jamSampaiAktual || '')
            : (item.jamSampaiAktual || '');
        const hasValidArr = Boolean(arrVal && !placeholderRe.test(String(arrVal).trim()));
        if (hasValidArr) return true;
        const stPerj = String(item.statusPerjalanan || '').toUpperCase().trim();
        const stSla = String(item.statusSla || '').toUpperCase().trim();
        const st = String(item.status || '').toUpperCase().trim();
        const stBal = String(item.statusBalikan || '').toUpperCase().trim();
        if (mode === 'return') {
            return stBal === 'SUDAH SELESAI' || stPerj === 'COMPLETED' || stSla === 'COMPLETED' || stSla === 'ON TIME' || stSla === 'LATE';
        }
        return stPerj === 'COMPLETED' || st === 'SUDAH SELESAI' || stSla === 'COMPLETED' || stSla === 'ON TIME' || stSla === 'LATE';
    },

    _buildNextRouteSLAHistory(existingOverride, newEntry) {
        const hist = [];
        if (existingOverride && Array.isArray(existingOverride.slaHistory) && existingOverride.slaHistory.length > 0) {
            existingOverride.slaHistory.forEach(h => {
                if (!h || !h.outbound) return;
                hist.push({
                    effectiveFrom: this._normalizeYMD(h.effectiveFrom) || '1970-01-01',
                    outbound: h.outbound,
                    return: h.return || h.outbound,
                    roundtrip: h.roundtrip || h.outbound,
                    savedAt: h.savedAt || existingOverride.updatedAt || '1970-01-01T00:00:00.000Z'
                });
            });
        } else if (existingOverride && existingOverride.outbound) {
            // Pertahankan override custom lama sebelum fitur tanggal berlaku agar perjalanan lama tidak ikut berubah
            hist.push({
                effectiveFrom: this._normalizeYMD(existingOverride.effectiveFrom) || '1970-01-01',
                outbound: existingOverride.outbound,
                return: existingOverride.return || existingOverride.outbound,
                roundtrip: existingOverride.roundtrip || existingOverride.outbound,
                savedAt: existingOverride.updatedAt || '1970-01-01T00:00:00.000Z'
            });
        }

        const effDate = this._normalizeYMD(newEntry.effectiveFrom) || this._getTodayYMDWIB();
        const nextRec = {
            effectiveFrom: effDate,
            outbound: newEntry.outbound,
            return: newEntry.return,
            roundtrip: newEntry.roundtrip,
            savedAt: newEntry.savedAt || new Date().toISOString()
        };

        const idxSame = hist.findIndex(h => h.effectiveFrom === effDate);
        if (idxSame >= 0) {
            hist[idxSame] = nextRec;
        } else {
            hist.push(nextRec);
        }

        hist.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
        return hist.slice(-30);
    },

    _buildMasterTripDocFromRouteSetting(routeObj, existingOverride = null, defaultEffectiveFrom = '') {
        const code = this.normalizeKontainerToFuso(String(routeObj.code || '').toUpperCase().trim());
        const tlc = String(routeObj.tlc || code.split(' ')[0] || '').toUpperCase().trim();
        const outH = this.parseDurationHHMMToHours(routeObj.outbound);
        const retH = this.parseDurationHHMMToHours(routeObj.return);
        const rtH = this.parseDurationHHMMToHours(routeObj.roundtrip);
        const spareMin = 0;

        const baseOut = !isNaN(outH) && outH > 0 ? outH : 16;
        const baseRet = !isNaN(retH) && retH > 0 ? retH : baseOut;
        const baseRt = !isNaN(rtH) && rtH > 0 ? rtH : Number((baseOut + baseRet).toFixed(4));
        const fleet = code.includes('G MAX') ? 'G MAX' : (code.includes('CDD') ? 'CDD' : 'FUSO');
        const nowIso = new Date().toISOString();
        const effectiveFrom = this._normalizeYMD(routeObj.effectiveFrom || defaultEffectiveFrom) || this._getTodayYMDWIB();
        const outboundHHMM = this.formatHoursToHHMM(baseOut);
        const returnHHMM = this.formatHoursToHHMM(baseRet);
        const roundtripHHMM = this.formatHoursToHHMM(baseRt);
        const slaHistory = this._buildNextRouteSLAHistory(existingOverride, {
            effectiveFrom,
            outbound: outboundHHMM,
            return: returnHHMM,
            roundtrip: roundtripHHMM,
            savedAt: nowIso
        });

        return {
            id: code,
            code,
            trip: code,
            tlc,
            rute: tlc,
            layanan: fleet,
            outboundHHMM,
            returnHHMM,
            roundtripHHMM,
            spareMinutes: spareMin,
            effectiveFrom,
            slaHistory,
            targetSLAOutboundHours: baseOut,
            targetSLAReturnHours: baseRet,
            targetSLARoundtripHours: baseRt,
            effectiveOutboundHours: Number(baseOut.toFixed(4)),
            effectiveReturnHours: Number(baseRet.toFixed(4)),
            effectiveRoundtripHours: Number(baseRt.toFixed(4)),
            status: 'ACTIVE',
            _isCustomSlaConfig: true,
            updatedAt: nowIso
        };
    },

    async saveRouteSLABatch(routeList = [], options = {}) {
        if (!Array.isArray(routeList) || routeList.length === 0) return { savedCount: 0 };
        const activeRole = (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_user_role') : '') || '';
        const normRole = this.normalizeRole ? this.normalizeRole(activeRole) : activeRole.toUpperCase();
        const allowedRoles = new Set(['DEVELOPER', 'OWNER', 'ADMIN', 'MANAGER', 'ASISTEN_MANAGER', 'SUPERVISOR']);
        if (!allowedRoles.has(normRole)) {
            throw new Error('⛔ Akses Ditolak: Hanya ADMIN / SUPERVISOR / MANAGEMENT yang dapat mengubah pengaturan estimasi SLA rute.');
        }

        const effectiveFromGlobal = this._normalizeYMD(options && options.effectiveFrom) || this._getTodayYMDWIB();
        const overrides = this.getRouteSLAOverridesMap();
        const batchOps = [];
        const savedDocs = [];

        routeList.forEach(r => {
            if (!r || !r.code) return;
            const normKey = this.normalizeKontainerToFuso(String(r.code || '').toUpperCase().trim());
            const existingOv = overrides[normKey] || null;
            const doc = this._buildMasterTripDocFromRouteSetting(r, existingOv, effectiveFromGlobal);
            savedDocs.push(doc);
            overrides[doc.code] = {
                tlc: doc.tlc,
                code: doc.code,
                outbound: doc.outboundHHMM,
                return: doc.returnHHMM,
                roundtrip: doc.roundtripHHMM,
                spareMinutes: doc.spareMinutes,
                effectiveFrom: doc.effectiveFrom,
                slaHistory: doc.slaHistory,
                isCustom: true,
                updatedAt: doc.updatedAt
            };
            batchOps.push({ type: 'set', colName: 'master_trips', docId: doc.code, data: doc, merge: true });
        });

        this._persistRouteSLAOverridesMap(overrides);

        // Simpan juga 1 dokumen agregat agar semua akun/perangkat lain langsung terima update real-time (< 1 detik, cuma 1 Read!)
        const aggPayload = {
            id: this._ROUTE_SLA_AGGREGATE_DOC_ID,
            _isRouteSlaAggregate: true,
            version: Date.now(),
            overrides,
            updatedAt: new Date().toISOString(),
            updatedBy: (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_active_username') : '') || 'Admin'
        };
        batchOps.push({
            type: 'set',
            colName: 'master_trips',
            docId: this._ROUTE_SLA_AGGREGATE_DOC_ID,
            data: aggPayload,
            merge: false
        });

        if (window.db && batchOps.length > 0) {
            const CHUNK = 150;
            for (let i = 0; i < batchOps.length; i += CHUNK) {
                await this.commitAtomicBatch(batchOps.slice(i, i + CHUNK), 25000);
            }
        } else {
            // Offline/fallback cache update
            const cur = this.getLocalStore('master_trips') || [];
            const map = new Map(cur.map(x => [x.code || x.id, x]));
            savedDocs.forEach(d => map.set(d.code, d));
            this.saveLocalStore('master_trips', Array.from(map.values()));
        }

        savedDocs.forEach(doc => {
            this.saveMasterDataToHosting('master_trips', doc.code, doc, false).catch(() => { });
        });
        this.saveMasterDataToHosting('master_trips', this._ROUTE_SLA_AGGREGATE_DOC_ID, aggPayload, false).catch(() => { });

        await this.logAuditEvent({
            waktu: this.formatStandardDateTime(),
            operator: (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_active_username') : '') || 'Admin',
            shiftId: this.getActiveShiftId(),
            modul: 'Pengaturan SLA Rute',
            kodeTugas: savedDocs.length === 1 ? savedDocs[0].code : `${savedDocs.length} Rute`,
            aktivitas: `Memperbarui estimasi sampai (mulai ${effectiveFromGlobal}) untuk ${savedDocs.length} rute (${savedDocs.slice(0, 4).map(d => d.code).join(', ')}${savedDocs.length > 4 ? ', ...' : ''})`
        }).catch(() => { });

        this.notifyDataMutated({ colName: 'master_trips', docId: savedDocs[0]?.code || 'batch', action: 'update', confirmed: true });
        try {
            if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
                window.dispatchEvent(new CustomEvent('jnt_route_sla_updated', {
                    detail: { savedCount: savedDocs.length, effectiveFrom: effectiveFromGlobal, codes: savedDocs.map(d => d.code) }
                }));
            }
        } catch (_) { }
        return { savedCount: savedDocs.length, effectiveFrom: effectiveFromGlobal };
    },

    async saveRouteSLASetting(routeObj, options = {}) {
        return this.saveRouteSLABatch([routeObj], options);
    },

    async resetRouteSLAToDefault(codeOrNull = null) {
        const activeRole = (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_user_role') : '') || '';
        const normRole = this.normalizeRole ? this.normalizeRole(activeRole) : activeRole.toUpperCase();
        const allowedRoles = new Set(['DEVELOPER', 'OWNER', 'ADMIN', 'MANAGER', 'ASISTEN_MANAGER', 'SUPERVISOR']);
        if (!allowedRoles.has(normRole)) {
            throw new Error('⛔ Akses Ditolak: Hanya ADMIN / SUPERVISOR / MANAGEMENT yang dapat mereset pengaturan SLA rute.');
        }

        const overrides = this.getRouteSLAOverridesMap();
        const keysToReset = codeOrNull
            ? [this.normalizeKontainerToFuso(String(codeOrNull).toUpperCase().trim())]
            : Object.keys(overrides);

        const batchOps = [];
        keysToReset.forEach(k => {
            delete overrides[k];
            batchOps.push({ type: 'delete', colName: 'master_trips', docId: k });
        });

        this._persistRouteSLAOverridesMap(overrides);
        const aggResetPayload = {
            id: this._ROUTE_SLA_AGGREGATE_DOC_ID,
            _isRouteSlaAggregate: true,
            version: Date.now(),
            overrides,
            updatedAt: new Date().toISOString(),
            updatedBy: (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_active_username') : '') || 'Admin'
        };
        batchOps.push({
            type: 'set',
            colName: 'master_trips',
            docId: this._ROUTE_SLA_AGGREGATE_DOC_ID,
            data: aggResetPayload,
            merge: false
        });
        if (window.db && batchOps.length > 0) {
            const CHUNK = 150;
            for (let i = 0; i < batchOps.length; i += CHUNK) {
                await this.commitAtomicBatch(batchOps.slice(i, i + CHUNK), 25000).catch(() => { });
            }
        }
        this.saveMasterDataToHosting('master_trips', this._ROUTE_SLA_AGGREGATE_DOC_ID, aggResetPayload, false).catch(() => { });

        // Bersihkan juga cache localStore master_trips untuk kode yang direset
        const cur = this.getLocalStore('master_trips') || [];
        const resetSet = new Set(keysToReset);
        this.saveLocalStore('master_trips', cur.filter(x => !resetSet.has(String(x.code || x.id || '').toUpperCase().trim())));

        this.notifyDataMutated({ colName: 'master_trips', docId: codeOrNull || 'RESET_ALL', action: 'delete', confirmed: true });
        try {
            if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
                window.dispatchEvent(new CustomEvent('jnt_route_sla_updated', { detail: { reset: true, keys: keysToReset } }));
            }
        } catch (_) { }
        return true;
    },

    /**
     * Cocokkan entri katalog rute (termasuk override & spare waktu dari menu Pengaturan) berdasarkan item trip.
     */
    matchRouteSLAConfig(item) {
        if (!item) return null;
        const catalog = this.getEffectiveRouteSLACatalog();
        const rawCombined = this.normalizeKontainerToFuso([
            item.trip || '',
            item.tlc || '',
            item.namaRute || '',
            item.rute || '',
            item.layanan || '',
            item.jenisMobil || '',
            item.jenisArmada || ''
        ].join(' ').toUpperCase().trim());
        if (!rawCombined) return null;

        // 1. Exact code match (misal "BDO CDD", "TKG FUSO", "WRG G MAX")
        for (const entry of catalog) {
            if (rawCombined === entry.code || new RegExp(`\\b${entry.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(rawCombined)) {
                return entry;
            }
        }

        // 2. Match berdasarkan kota/kode + jenis armada (KONTAINER otomatis masuk ke FUSO)
        const isGMax = rawCombined.includes('G MAX') || rawCombined.includes('GMAX') || rawCombined.includes('GRAN MAX');
        const isCDD = rawCombined.includes('CDD') || rawCombined.includes('ENGKEL') || rawCombined.includes('BOX') || rawCombined.includes('SMALL');
        const desiredFleet = isGMax ? 'G MAX' : (isCDD ? 'CDD' : 'FUSO');

        const tokens = rawCombined.split(/[\s\-_\/(),.]+/).filter(Boolean);
        const cityAliases = {
            'BDG': 'BDO', 'YOGYA': 'JOG', 'JOGJA': 'JOG', 'SURAKARTA': 'SOC',
            'TASIK': 'TSK', 'TSM': 'TSK', 'CBN': 'CRN', 'PWT': 'PWO', 'BALI': 'DPS'
        };
        const normalizedTokens = new Set(tokens.map(t => cityAliases[t] || t));

        const cityMatches = catalog.filter(entry => {
            const codePrefix = entry.code.split(' ')[0];
            const tlcUpper = entry.tlc.toUpperCase();
            return normalizedTokens.has(codePrefix) ||
                normalizedTokens.has(tlcUpper) ||
                (tlcUpper.length > 3 && rawCombined.includes(tlcUpper));
        });

        if (cityMatches.length > 0) {
            const exactFleet = cityMatches.find(e => e.code.endsWith(' ' + desiredFleet));
            if (exactFleet) return exactFleet;
            const fallbackFuso = cityMatches.find(e => e.code.endsWith(' FUSO'));
            return fallbackFuso || cityMatches[0];
        }

        return null;
    },

    /**
     * Resolusi Target SLA Resmi J&T Express berdasarkan Rute / TLC / Jenis Armada,
     * menghormati Tanggal Mulai Berlaku (effectiveFrom) & penguncian armada yang sudah sampai.
     * - Armada yang SUDAH SAMPAI tidak terpengaruh perubahan estimasi baru.
     * - Armada yang berangkat SEBELUM tanggal berlaku (effectiveFrom) tetap memakai estimasi sebelumnya/default.
     * - Armada yang SEDANG BERJALAN / BARU berangkat pada atau setelah effectiveFrom memakai estimasi terbaru.
     * mode: 'outbound' | 'return' | 'roundtrip'
     */
    getOfficialRouteTargetSLA(item, mode = 'outbound') {
        if (!item) return mode === 'roundtrip' ? 32 : 16;
        const defaultFallback = mode === 'roundtrip' ? 32 : 16;
        const isCompleted = this._isTripArrivedForSLA(item, mode);

        // 1. Jika perjalanan sudah selesai & target SLA-nya sudah dikunci saat konfirmasi tiba, selalu gunakan nilai terkunci
        if (isCompleted) {
            if (mode === 'return') {
                const lockedRet = parseFloat(item.lockedTargetSLABalikanHours);
                if (!isNaN(lockedRet) && lockedRet > 0) return Number(lockedRet.toFixed(4));
            } else if (mode === 'outbound') {
                const lockedOut = parseFloat(item.lockedTargetSLAHours);
                if (!isNaN(lockedOut) && lockedOut > 0) return Number(lockedOut.toFixed(4));
            }
        }

        const pickModeHours = (entry) => {
            if (!entry) return NaN;
            const raw = mode === 'return'
                ? (entry.return || entry.outbound)
                : (mode === 'roundtrip' ? entry.roundtrip : entry.outbound);
            const h = this.parseDurationHHMMToHours(raw);
            return (!isNaN(h) && h > 0) ? Number(h.toFixed(4)) : NaN;
        };

        const matched = this.matchRouteSLAConfig(item);
        if (matched) {
            const baselineEntry = {
                outbound: matched.defaultOutbound || matched.outbound,
                return: matched.defaultReturn || matched.return,
                roundtrip: matched.defaultRoundtrip || matched.roundtrip
            };

            if (!matched.isCustom) {
                const baseH = pickModeHours(baselineEntry);
                return !isNaN(baseH) ? baseH : defaultFallback;
            }

            // Susun riwayat versi estimasi (terurut ascending berdasarkan effectiveFrom)
            const history = (Array.isArray(matched.slaHistory) && matched.slaHistory.length > 0)
                ? matched.slaHistory.slice().sort((a, b) => String(a.effectiveFrom || '').localeCompare(String(b.effectiveFrom || '')))
                : [{
                    effectiveFrom: this._normalizeYMD(matched.effectiveFrom) || '',
                    outbound: matched.outbound,
                    return: matched.return,
                    roundtrip: matched.roundtrip,
                    savedAt: matched.updatedAt || ''
                }];

            const depStr = mode === 'return'
                ? (item.jamBerangkatGateway || item.jamBerangkat || '')
                : (item.jamBerangkat || '');
            const depDate = depStr ? this.parseStandardDate(depStr) : null;
            const depYMD = this._dateToYMD(depDate);

            // Jika tidak ada tanggal keberangkatan (misal preview di Pengaturan / Master / form input baru), pakai versi terbaru
            if (!depYMD && !isCompleted) {
                const latestH = pickModeHours(history[history.length - 1]) || pickModeHours(matched);
                return !isNaN(latestH) ? latestH : defaultFallback;
            }

            if (isCompleted) {
                // Armada SUDAH SAMPAI: hanya boleh memakai perubahan yang:
                // (a) berlaku <= tanggal keberangkatan armada, DAN
                // (b) disimpan SEBELUM armada tersebut tiba (perubahan setelah tiba tidak ikut mengubah sejarah!)
                const arrStr = mode === 'return'
                    ? (item.jamSampaiJKT999 || item.jamSampaiAktual || '')
                    : (item.jamSampaiAktual || '');
                const arrDate = arrStr ? this.parseStandardDate(arrStr) : null;
                const arrMs = arrDate ? arrDate.getTime() : 0;

                let chosen = null;
                for (let idx = 0; idx < history.length; idx++) {
                    const ver = history[idx];
                    const verEff = this._normalizeYMD(ver.effectiveFrom);
                    if (verEff && depYMD && verEff > depYMD) continue;
                    const savedMs = ver.savedAt ? Date.parse(ver.savedAt) : 0;
                    if (arrMs > 0 && savedMs > 0 && savedMs > arrMs) continue;
                    if (arrMs === 0 && savedMs > 0 && depDate && savedMs > depDate.getTime()) continue;
                    chosen = ver;
                }
                if (chosen) {
                    const h = pickModeHours(chosen);
                    if (!isNaN(h)) return h;
                }
                const baseH = pickModeHours(baselineEntry);
                return !isNaN(baseH) ? baseH : defaultFallback;
            }

            // Armada SEDANG BERJALAN / BARU: cari versi terbaru dengan effectiveFrom <= tanggal keberangkatan
            let chosenActive = null;
            for (let idx = 0; idx < history.length; idx++) {
                const ver = history[idx];
                const verEff = this._normalizeYMD(ver.effectiveFrom);
                if (!verEff || verEff <= depYMD) {
                    chosenActive = ver;
                }
            }
            if (chosenActive) {
                const h = pickModeHours(chosenActive);
                if (!isNaN(h)) return h;
            }
            // Berangkat sebelum tanggal mulai berlaku (effectiveFrom) -> tetap gunakan estimasi default/sebelumnya
            const baseH = pickModeHours(baselineEntry);
            return !isNaN(baseH) ? baseH : defaultFallback;
        }

        const existingTarget = mode === 'return'
            ? parseFloat(item.targetSLABalikanHours || item.targetSLAReturnHours || item.targetSLAHours)
            : (mode === 'roundtrip'
                ? parseFloat(item.targetSLARoundtripHours || item.targetSLAPP)
                : parseFloat(item.targetSLAHours || item.targetSLAOutboundHours));
        return (!isNaN(existingTarget) && existingTarget > 0) ? existingTarget : defaultFallback;
    },

    resolveEffectiveTargetSLAHours(item) {
        if (!item) return 16;
        const matched = this.matchRouteSLAConfig(item);
        // Single Source of Truth: setiap rute yang ada di tabel Pengaturan Estimasi SLA (+ Spare Waktu)
        // SELALU mengikuti pengaturan terbaru (baik custom maupun default resmi), bukan nilai lama/desimal Excel.
        if (matched) {
            return this.getOfficialRouteTargetSLA(item, 'outbound');
        }
        const savedH = parseFloat(item.targetSLAHours || item.targetSLAOutboundHours);
        if (!isNaN(savedH) && savedH > 0) {
            return savedH;
        }
        return 16;
    },

    resolveEffectiveReturnSLAHours(item) {
        if (!item) return 16;
        const matched = this.matchRouteSLAConfig(item);
        if (matched) {
            return this.getOfficialRouteTargetSLA(item, 'return');
        }
        const savedH = parseFloat(item.targetSLABalikanHours || item.targetSLAReturnHours);
        if (!isNaN(savedH) && savedH > 0) {
            return savedH;
        }
        return 16;
    },

    resolveEffectiveRoundtripSLAHours(item) {
        if (!item) return 32;
        const matched = this.matchRouteSLAConfig(item);
        if (matched) {
            return this.getOfficialRouteTargetSLA(item, 'roundtrip');
        }
        const savedH = parseFloat(item.targetSLARoundtripHours || item.targetSLAPP);
        if (!isNaN(savedH) && savedH > 0) {
            return savedH;
        }
        return 32;
    },

    async lookupTripMaster(tripCode) {
        const cleanCode = this.normalizeKontainerToFuso(String(tripCode || '').toUpperCase().trim());
        const localTrips = this.getLocalStore('master_trips') || [];
        const foundLocal = localTrips.find(t => this.normalizeKontainerToFuso(String(t.code || t.id || '').toUpperCase().trim()) === cleanCode);
        if (foundLocal) {
            const outBase = parseFloat(foundLocal.targetSLAOutboundHours) || this.getOfficialRouteTargetSLA({ trip: cleanCode }, 'outbound');
            const retBase = parseFloat(foundLocal.targetSLAReturnHours) || outBase;
            const rtBase = parseFloat(foundLocal.targetSLARoundtripHours) || (outBase + retBase);
            return {
                ...foundLocal,
                code: cleanCode,
                trip: cleanCode,
                spareMinutes: 0,
                targetSLAOutboundHours: Number(outBase.toFixed(4)),
                targetSLAReturnHours: Number(retBase.toFixed(4)),
                targetSLARoundtripHours: Number(rtBase.toFixed(4))
            };
        }

        const matched = this.matchRouteSLAConfig({ trip: cleanCode, tlc: cleanCode, namaRute: cleanCode });
        const officialOut = this.getOfficialRouteTargetSLA({ trip: cleanCode, tlc: cleanCode, namaRute: cleanCode }, 'outbound');
        const officialRet = this.getOfficialRouteTargetSLA({ trip: cleanCode, tlc: cleanCode, namaRute: cleanCode }, 'return');
        const officialRt = this.getOfficialRouteTargetSLA({ trip: cleanCode, tlc: cleanCode, namaRute: cleanCode }, 'roundtrip');
        return {
            trip: matched ? matched.code : cleanCode,
            code: matched ? matched.code : cleanCode,
            rute: matched ? `JAKARTA - ${matched.tlc}` : `JAKARTA - ${cleanCode}`,
            tlc: matched ? matched.tlc : cleanCode,
            layanan: cleanCode.includes('G MAX') ? 'G MAX' : (cleanCode.includes('CDD') ? 'CDD' : 'FUSO'),
            wilayah: 'JAWA',
            targetSLAOutboundHours: officialOut,
            targetSLAReturnHours: officialRet,
            targetSLARoundtripHours: officialRt,
            spareMinutes: matched ? (Number(matched.spareMinutes) || 0) : 0,
            status: 'ACTIVE'
        };
    },

    subscribeMasterTrips(callback) {
        return this.createSub('master_trips', (list) => {
            const visibleList = (Array.isArray(list) ? list : []).filter(doc =>
                doc && doc.id !== this._ROUTE_SLA_AGGREGATE_DOC_ID && !doc._isRouteSlaAggregate
            );
            try {
                const overrides = {};
                visibleList.forEach(doc => {
                    if (!doc || !doc._isCustomSlaConfig) return;
                    const code = this.normalizeKontainerToFuso(String(doc.code || doc.id || '').toUpperCase().trim());
                    if (!code) return;
                    overrides[code] = {
                        tlc: String(doc.tlc || doc.rute || code.split(' ')[0] || '').toUpperCase().trim(),
                        code,
                        outbound: doc.outboundHHMM || this.formatHoursToHHMM(doc.targetSLAOutboundHours),
                        return: doc.returnHHMM || this.formatHoursToHHMM(doc.targetSLAReturnHours ?? doc.targetSLAOutboundHours),
                        roundtrip: doc.roundtripHHMM || this.formatHoursToHHMM(doc.targetSLARoundtripHours ?? ((doc.targetSLAOutboundHours || 0) * 2)),
                        spareMinutes: Number(doc.spareMinutes) || 0,
                        effectiveFrom: doc.effectiveFrom || '',
                        slaHistory: Array.isArray(doc.slaHistory) ? doc.slaHistory : [],
                        isCustom: true,
                        updatedAt: doc.updatedAt || ''
                    };
                });
                const prevRaw = (typeof localStorage !== 'undefined') ? (localStorage.getItem(this._ROUTE_SLA_STORAGE_KEY) || '{}') : '{}';
                const nextRaw = JSON.stringify(overrides);
                if (prevRaw !== nextRaw) {
                    this._persistRouteSLAOverridesMap(overrides);
                    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
                        window.dispatchEvent(new CustomEvent('jnt_route_sla_updated', { detail: { overrides } }));
                        window.dispatchEvent(new CustomEvent('jnt_data_updated', { detail: { collection: 'master_trips' } }));
                    }
                }
            } catch (_) { }
            if (typeof callback === 'function') callback(visibleList);
        });
    },

    async saveMasterTrip(tripData) {
        const doc = { ...tripData, id: tripData.code, status: tripData.status || 'ACTIVE' };
        const saved = await this.saveDoc('master_trips', tripData.code, doc, true);
        this.saveMasterDataToHosting('master_trips', tripData.code, saved, false).catch(() => { });
        return saved;
    },

    async deleteMasterTrip(tripCode) {
        const incomingCheck = (this.getLocalStore('incoming') || []).some(i => i.trip === tripCode);
        if (incomingCheck) {
            const saved = await this.saveDoc('master_trips', tripCode, { status: 'INACTIVE' }, true);
            this.saveMasterDataToHosting('master_trips', tripCode, { status: 'INACTIVE' }, false).catch(() => { });
            return saved;
        }
        const deleted = await this.deleteDoc('master_trips', tripCode);
        this.saveMasterDataToHosting('master_trips', tripCode, null, true).catch(() => { });
        return deleted;
    },

    subscribeMasterFleets(callback) {
        return this.createSub('master_fleets', callback);
    },

    async saveMasterFleet(fleetData) {
        const docId = fleetData.platNomor.replace(/\s+/g, '');
        const doc = { ...fleetData, id: docId };
        const saved = await this.saveDoc('master_fleets', docId, doc, true);
        this.saveMasterDataToHosting('master_fleets', docId, saved, false).catch(() => { });
        return saved;
    },

    async deleteMasterFleet(platNomor) {
        const docId = platNomor.replace(/\s+/g, '');
        const deleted = await this.deleteDoc('master_fleets', docId);
        this.saveMasterDataToHosting('master_fleets', docId, null, true).catch(() => { });
        return deleted;
    },

    subscribeMasterDrivers(callback) {
        return this.createSub('master_drivers', callback);
    },

    async saveMasterDriver(driverData) {
        const docId = driverData.nama.toLowerCase().replace(/\s+/g, '_');
        const doc = { ...driverData, id: docId };
        const saved = await this.saveDoc('master_drivers', docId, doc, true);
        this.saveMasterDataToHosting('master_drivers', docId, saved, false).catch(() => { });
        return saved;
    },

    async deleteMasterDriver(nama) {
        const docId = nama.toLowerCase().replace(/\s+/g, '_');
        const deleted = await this.deleteDoc('master_drivers', docId);
        this.saveMasterDataToHosting('master_drivers', docId, null, true).catch(() => { });
        return deleted;
    },

    subscribeMasterReasons(callback) {
        return this.createSub('master_reasons', (list) => {
            const clean = (Array.isArray(list) ? list : []).filter(item =>
                item && item.id !== '__system_general_settings__' && !item._isSystemGeneralSettings
            );
            if (typeof callback === 'function') callback(clean);
        });
    },

    // ----------------------------------------------------
    // 2c. GLOBAL SYSTEM GENERAL SETTINGS (CLOUD FIRESTORE + HOSTING SYNC)
    // Menyimpan Nama Sistem, Perusahaan, Alamat, Zona Waktu, Format Waktu, Format Tanggal & Bahasa
    // di dokumen 'master_reasons/__system_general_settings__' (read: semua role, write: Admin/Management/SPV)
    // agar seluruh akun & perangkat di komputer/HP lain otomatis tersinkronisasi!
    // ----------------------------------------------------
    _SYSTEM_GENERAL_SETTINGS_DOC_ID: '__system_general_settings__',
    _SYSTEM_GENERAL_SETTINGS_KEY: 'jnt_system_general_settings_v1',
    _SYSTEM_GENERAL_SETTINGS_TS_KEY: 'jnt_system_general_settings_ts_v1',

    DEFAULT_SYSTEM_GENERAL_SETTINGS: {
        systemName: 'Transportation Monitoring System',
        companyName: 'J&T Express',
        address: 'Jl. Raya Bandara Soekarno-Hatta No.1, Tangerang, Banten',
        timezone: 'Asia/Jakarta',
        timeFormat: '24h',
        dateFormat: 'dd/mm/yyyy',
        language: 'id'
    },

    _normalizeSystemGeneralSettings(raw) {
        const d = this.DEFAULT_SYSTEM_GENERAL_SETTINGS;
        const src = (raw && typeof raw === 'object') ? raw : {};
        const validTz = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'];
        const validTf = ['24h', '12h'];
        const validDf = ['dd/mm/yyyy', 'mm/dd/yyyy', 'yyyy-mm-dd'];
        const validLang = ['id', 'en'];
        return {
            systemName: String(src.systemName || d.systemName).trim() || d.systemName,
            companyName: String(src.companyName || d.companyName).trim() || d.companyName,
            address: String(src.address || d.address).trim() || d.address,
            timezone: validTz.includes(src.timezone) ? src.timezone : d.timezone,
            timeFormat: validTf.includes(src.timeFormat) ? src.timeFormat : d.timeFormat,
            dateFormat: validDf.includes(src.dateFormat) ? src.dateFormat : d.dateFormat,
            language: validLang.includes(src.language) ? src.language : d.language,
            updatedAt: src.updatedAt || '',
            updatedBy: src.updatedBy || ''
        };
    },

    getSystemGeneralSettings() {
        try {
            if (typeof localStorage !== 'undefined') {
                const raw = localStorage.getItem(this._SYSTEM_GENERAL_SETTINGS_KEY);
                if (raw) {
                    const parsed = JSON.parse(raw);
                    if (parsed && typeof parsed === 'object') {
                        return this._normalizeSystemGeneralSettings(parsed);
                    }
                }
            }
        } catch (_) { }
        return this._normalizeSystemGeneralSettings(null);
    },

    async syncSystemGeneralSettingsFromCloud(force = false) {
        const TTL_MS = 5 * 60 * 1000; // 5 menit (hemat kuota, 1 doc .get() ringan)
        try {
            if (!force && typeof localStorage !== 'undefined') {
                const lastTs = Number(localStorage.getItem(this._SYSTEM_GENERAL_SETTINGS_TS_KEY) || '0');
                if (lastTs > 0 && (Date.now() - lastTs) < TTL_MS) {
                    return this.getSystemGeneralSettings();
                }
            }
        } catch (_) { }

        let cloudData = null;
        if (typeof window !== 'undefined' && window.db) {
            try {
                // Tunggu Firebase Auth siap jika belum ter-restore
                if (window.auth && !window.auth.currentUser) {
                    await new Promise((res) => {
                        let done = false;
                        const finish = () => { if (!done) { done = true; clearTimeout(t); if (typeof u === 'function') u(); res(); } };
                        const t = setTimeout(finish, 2000);
                        const u = window.auth.onAuthStateChanged((usr) => { if (usr && !usr.isAnonymous) finish(); });
                    });
                }
                if (!window.auth || (window.auth.currentUser && !window.auth.currentUser.isAnonymous)) {
                    const snap = await window.db.collection('master_reasons').doc(this._SYSTEM_GENERAL_SETTINGS_DOC_ID).get();
                    if (snap && snap.exists) {
                        cloudData = snap.data();
                    }
                }
            } catch (err) {
                console.debug('[SYSTEM SETTINGS] Firestore read notice:', err.code || err.message);
            }
        }

        // Fallback baca dari arsip master_reasons di Hosting jika belum ada di Firestore
        if (!cloudData && this._hostingArchiveStore && this._hostingArchiveStore.master_reasons) {
            const fromHost = this._hostingArchiveStore.master_reasons.get(this._SYSTEM_GENERAL_SETTINGS_DOC_ID);
            if (fromHost) cloudData = fromHost;
        }

        const normalized = cloudData ? this._normalizeSystemGeneralSettings(cloudData) : this.getSystemGeneralSettings();
        try {
            if (typeof localStorage !== 'undefined') {
                if (cloudData) {
                    localStorage.setItem(this._SYSTEM_GENERAL_SETTINGS_KEY, JSON.stringify(normalized));
                }
                localStorage.setItem(this._SYSTEM_GENERAL_SETTINGS_TS_KEY, String(Date.now()));
            }
        } catch (_) { }

        if (cloudData && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
            window.dispatchEvent(new CustomEvent('jnt_system_general_settings_updated', { detail: normalized }));
        }
        return normalized;
    },

    async saveSystemGeneralSettings(settingsInput) {
        const role = this.getVerifiedRole ? this.getVerifiedRole() : '';
        const allowedWriters = new Set(['DEVELOPER', 'OWNER', 'ADMIN', 'MANAGER', 'ASISTEN_MANAGER', 'SUPERVISOR']);
        if (!allowedWriters.has(role)) {
            throw new Error('⛔ Akses Ditolak: Hanya Admin / Management / Supervisor yang dapat mengubah Informasi Sistem global.');
        }

        const operator = (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_active_username') : '') || 'Admin';
        const payload = {
            ...this._normalizeSystemGeneralSettings(settingsInput),
            id: this._SYSTEM_GENERAL_SETTINGS_DOC_ID,
            _isSystemGeneralSettings: true,
            updatedAt: new Date().toISOString(),
            updatedBy: operator
        };

        if (typeof window !== 'undefined' && window.db) {
            await this._withFirestoreTimeout(
                window.db.collection('master_reasons').doc(this._SYSTEM_GENERAL_SETTINGS_DOC_ID).set(payload, { merge: true }),
                'Simpan Informasi Sistem ke Cloud',
                15000
            );
        }

        // Backup juga ke Hosting cPanel (master_data.php)
        if (typeof this.saveMasterDataToHosting === 'function') {
            this.saveMasterDataToHosting('master_reasons', this._SYSTEM_GENERAL_SETTINGS_DOC_ID, payload, false).catch(() => { });
        }

        try {
            if (typeof localStorage !== 'undefined') {
                localStorage.setItem(this._SYSTEM_GENERAL_SETTINGS_KEY, JSON.stringify(payload));
                localStorage.setItem(this._SYSTEM_GENERAL_SETTINGS_TS_KEY, String(Date.now()));
            }
        } catch (_) { }

        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
            window.dispatchEvent(new CustomEvent('jnt_system_general_settings_updated', { detail: payload }));
        }
        return payload;
    },

    async saveMasterReason(reasonData) {
        const saved = await this.saveDoc('master_reasons', reasonData.id, reasonData, true);
        this.saveMasterDataToHosting('master_reasons', reasonData.id, saved, false).catch(() => { });
        return saved;
    },

    // ----------------------------------------------------
    // 3. INCOMING TRIPS (SINGLE SOURCE OF TRUTH)
    // ----------------------------------------------------
    async checkDuplicateKodeTugas(kodeTugas) {
        if (!kodeTugas) return false;
        const targetClean = kodeTugas.trim().toLowerCase();
        // Cek langsung dari gabungan Memory Cache + Hosting Archive (0 Read Firestore!)
        const items = [
            ...(this.getLocalStore('incoming') || []),
            ...(this.getLocalStore('sla_outbound') || [])
        ];
        const foundInMemory = items.some(d =>
            (d.id && String(d.id).toLowerCase() === targetClean) ||
            (d.kodeTugas && String(d.kodeTugas).toLowerCase() === targetClean)
        );
        if (foundInMemory) return true;

        // Jika belum ada di memori, cek hanya 1 dokumen spesifik di Firestore (maks 1 Read, bukan .get() seluruh koleksi)
        if (window.db) {
            try {
                const docSnap = await window.db.collection('incoming').doc(kodeTugas.trim()).get();
                if (docSnap.exists) return true;
            } catch (err) {
                console.warn("checkDuplicateKodeTugas Firestore doc notice:", err.message);
            }
        }
        return false;
    },

    subscribeIncoming(callback) {
        return this.createSub('incoming', callback);
    },

    async addIncomingTrip(tripData) {
        this._unmarkTripAsDeleted(tripData && tripData.kodeTugas);
        const isDuplicate = await this.checkDuplicateKodeTugas(tripData.kodeTugas);
        if (isDuplicate) {
            throw new Error(`⚠️ Kode Tugas "${tripData.kodeTugas}" sudah terdaftar di sistem! Silakan gunakan Kode Tugas unik.`);
        }

        const normalizedTrip = this.normalizeKontainerToFuso(tripData.trip || '');
        const normalizedTlc = this.normalizeKontainerToFuso(tripData.tlc || '');
        const masterInfo = await this.lookupTripMaster(normalizedTrip || normalizedTlc);
        const shiftId = this.getActiveShiftId();

        const fullTripData = {
            ...tripData,
            trip: normalizedTrip || tripData.trip,
            namaRute: tripData.namaRute || masterInfo.rute,
            tlc: normalizedTlc || masterInfo.tlc,
            tripType: this.normalizeKontainerToFuso(tripData.tripType || '') || masterInfo.layanan,
            wilayah: masterInfo.wilayah,
            targetSLAOutboundHours: masterInfo.targetSLAOutboundHours,
            targetSLAReturnHours: masterInfo.targetSLAReturnHours,
            targetSLARoundtripHours: masterInfo.targetSLARoundtripHours,
            shiftId: shiftId,
            createdAt: new Date().toISOString()
        };

        const slaDoc = {
            kodeTugas: tripData.kodeTugas,
            trip: fullTripData.trip,
            namaRute: fullTripData.namaRute,
            platNomor: fullTripData.platNomor,
            vendor: fullTripData.vendor || "J&T",
            driver1: fullTripData.driver1 || "",
            driverPhone: fullTripData.driverPhone || "",
            driver2: fullTripData.driver2 || "",
            driver2Phone: fullTripData.driver2Phone || "",
            jamBerangkat: fullTripData.jamBerangkat,
            totalAwb: fullTripData.totalAwb || 0,
            jamSampaiAktual: "",
            durasiBerangkatMinutes: 0,
            targetSLAHours: masterInfo.targetSLAOutboundHours,
            lateMinutes: 0,
            statusSla: "BERJALAN",
            alasan: "",
            inputBy: tripData.inputBy || sessionStorage.getItem('jnt_active_username') || "Operator",
            shiftId: shiftId
        };

        const roundtripDoc = {
            kodeTugas: tripData.kodeTugas,
            trip: fullTripData.trip,
            vendor: fullTripData.vendor || "PT. SERIKAT HANTAR EKSPEDISI (SERYU)",
            platNomor: fullTripData.platNomor || "",
            wilayah: masterInfo.wilayah,
            targetSLAPP: masterInfo.targetSLARoundtripHours,
            totalDurasiPPMinutes: 0,
            totalLatePPMinutes: 0,
            statusRoundtrip: "WAITING_RETURN",
            keterangan: "Menunggu data perjalanan balikan dari Gateway"
        };

        // Monitoring 4H Record (42 slot 7 hari)
        const todayStr = new Date().toISOString().split('T')[0];
        const allSlotKeys = this.getMonitoringSlotKeys();
        const depSlotIdx = this.getDepartureSlotIndex(fullTripData.jamBerangkat);
        const departureSlotKey = allSlotKeys[depSlotIdx] || '00:00';
        const initialSlots = {};
        allSlotKeys.forEach(k => { initialSlots[k] = null; });

        initialSlots[departureSlotKey] = {
            lokasi: "OUT JKT999",
            keterangan: "Keberangkatan Awal",
            jenisUpdate: "Lokasi Normal",
            jamUpdateAktual: fullTripData.jamBerangkat,
            inputBy: fullTripData.inputBy,
            shiftId: shiftId,
            statusUpdate: "SUDAH UPDATE"
        };

        const monDoc = {
            kodeTugas: tripData.kodeTugas,
            tanggalMonitoring: todayStr,
            trip: fullTripData.trip,
            namaRute: fullTripData.namaRute,
            platNomor: fullTripData.platNomor,
            vendor: fullTripData.vendor || "J&T",
            driver1: fullTripData.driver1,
            driverPhone: fullTripData.driverPhone || "",
            driver2: fullTripData.driver2 || "",
            driver2Phone: fullTripData.driver2Phone || "",
            jamBerangkat: fullTripData.jamBerangkat || "",
            slots: initialSlots,
            lastUpdateSlot: departureSlotKey,
            lastUpdateLokasi: "OUT JKT999",
            lastUpdateTime: fullTripData.jamBerangkat,
            lastUpdateBy: fullTripData.inputBy,
            statusPerjalanan: "ON PROGRESS"
        };

        // ⚡ ATOMIC WRITEBATCH: Simpan ke 4 koleksi SSOT secara atomik (100% serentak terkonfirmasi Server ACK)
        await this.commitAtomicBatch([
            { type: 'set', colName: 'incoming', docId: tripData.kodeTugas, data: fullTripData, merge: true },
            { type: 'set', colName: 'sla_outbound', docId: tripData.kodeTugas, data: slaDoc, merge: true },
            { type: 'set', colName: 'sla_roundtrip', docId: tripData.kodeTugas, data: roundtripDoc, merge: true },
            { type: 'set', colName: 'monitoring_4h', docId: tripData.kodeTugas, data: monDoc, merge: true }
        ]);

        // Log Audit Event
        await this.logAuditEvent({
            waktu: this.formatStandardDateTime(),
            operator: tripData.inputBy || sessionStorage.getItem('jnt_active_username') || "Operator",
            shiftId: shiftId,
            modul: "Incoming SSOT",
            kodeTugas: tripData.kodeTugas,
            aktivitas: `Input Transaksi Incoming Trip Baru (${fullTripData.trip} - ${fullTripData.platNomor})`
        });

        return fullTripData;
    },

    async updateIncomingTrip(kodeTugas, updateObj) {
        return this.saveDoc('incoming', kodeTugas, updateObj, true);
    },

    /**
     * Import / Sinkronisasi data perjalanan dari Excel (SLA & Monitoring 4 Jam).
     * Jam keberangkatan otomatis terisi di SLA Vendor dan slot OUT JKT999 Monitoring 4H.
     */
    async importTripFromExcel(row, options = { upsert: true }) {
        if (!row || !row.kodeTugas) {
            throw new Error('Kode Tugas wajib ada pada setiap baris data Excel.');
        }
        const kode = String(row.kodeTugas).trim();
        this._unmarkTripAsDeleted(kode);
        const plat = String(row.platNomor || '-').trim();
        const trip = this.normalizeKontainerToFuso(String(row.trip || row.rute || row.namaRute || row.tlc || 'JKT - SUB').trim());

        // Normalisasi Vendor Resmi J&T
        const rawVendor = String(row.vendor || '').trim();
        const vendor = this.normalizeVendorName(rawVendor, plat);

        // Ekstraksi & Pencocokan Driver dan Nomor Telepon Driver
        const rawDriver = String(row.driver1 || row.driver || '-').trim();
        const explicitPhone = String(row.driverPhone || row.noHpDriver || row.phone || '').trim();
        const d1Info = this.extractDriverAndPhone(rawDriver, explicitPhone);
        const driver1 = d1Info.driver1;
        const driverPhone = d1Info.driverPhone;

        const rawDriver2 = String(row.driver2 || d1Info.driver2 || '').trim();
        const explicitPhone2 = String(row.driver2Phone || d1Info.driver2Phone || '').trim();
        const d2Info = rawDriver2 ? this.extractDriverAndPhone(rawDriver2, explicitPhone2) : { driver1: '', driverPhone: '' };
        const driver2 = d2Info.driver1 !== '-' ? d2Info.driver1 : '';
        const driver2Phone = d2Info.driverPhone || '';

        const jamBerangkat = String(row.jamBerangkat || row.waktuBerangkat || '').trim();
        const targetSLA = row.targetSLA || row.targetSLAOutboundHours || null;
        let jamSampai = String(row.jamSampai || row.jamSampaiAktual || '').trim();
        if (/^(kosong|belum|nihil|-|—|null|undefined|n\/a)$/i.test(jamSampai)) {
            jamSampai = '';
        }

        // Ekstraksi Total AWB (Format Angka / Ribuan)
        const rawAwb = (row.totalAwb !== undefined && row.totalAwb !== null) ? row.totalAwb : (row.awb || row.jumlahAwb || row.total_awb || null);
        let totalAwb = null;
        if (rawAwb !== null && rawAwb !== undefined && rawAwb !== '') {
            if (typeof rawAwb === 'number') {
                totalAwb = Math.round(rawAwb);
            } else {
                const s = String(rawAwb).replace(/\s+/g, '');
                const cleanDigits = (/^\d{1,3}([.,]\d{3})+$/.test(s)) ? s.replace(/[.,]/g, '') : s.replace(/[^\d]/g, '');
                const n = parseInt(cleanDigits, 10);
                if (!isNaN(n) && n > 0) totalAwb = n;
            }
        }

        const inputBy = row.inputBy || sessionStorage.getItem('jnt_active_username') || 'Operator';
        const shiftId = this.getActiveShiftId();

        const existingIncoming = this.getLocalStore('incoming') || [];
        const existing = existingIncoming.find(i => (i.kodeTugas || i.id) === kode);

        if (existing && !options.upsert) {
            throw new Error(`Kode Tugas ${kode} sudah terdaftar di sistem.`);
        }

        const masterInfo = await this.lookupTripMaster(trip || row.tlc);
        const resolvedJamBerangkat = jamBerangkat ? this.formatStandardDateTime(jamBerangkat) : (existing ? existing.jamBerangkat : this.formatStandardDateTime());
        const hasExplicitExcelArrival = Boolean(jamSampai);
        const resolvedJamSampaiRaw = hasExplicitExcelArrival ? this.formatStandardDateTime(jamSampai) : (existing ? existing.jamSampaiAktual : '');
        const resolvedJamSampai = resolvedJamSampaiRaw
            ? this.normalizeArrivalAgainstDeparture(resolvedJamBerangkat, resolvedJamSampaiRaw, targetSLA ? parseFloat(targetSLA) : masterInfo.targetSLAOutboundHours)
            : '';
        const resolvedTlc = (row.tlc && row.tlc !== '-')
            ? this.normalizeKontainerToFuso(row.tlc)
            : (/\b(CDD|FUSO|KONTAINER|CONTAINER)\b/i.test(trip) ? this.normalizeKontainerToFuso(trip) : (masterInfo.tlc || trip.substring(0, 3).toUpperCase()));
        const resolvedNamaRute = (row.namaRute && row.namaRute !== '-') ? row.namaRute : (masterInfo.rute || trip);
        const resolvedAlasan = (row.alasan !== undefined && row.alasan !== null && String(row.alasan).trim() !== '')
            ? String(row.alasan).trim()
            : (existing ? (existing.alasan || '') : '');
        const finalDriver1 = (driver1 && driver1 !== '-') ? driver1 : (existing && existing.driver1 ? existing.driver1 : '-');
        const finalDriverPhone = driverPhone || (existing ? (existing.driverPhone || '') : '');
        const finalDriver2 = driver2 || (existing ? (existing.driver2 || '') : '');
        const finalDriver2Phone = driver2Phone || (existing ? (existing.driver2Phone || '') : '');

        // 1. Data SSOT Incoming
        const tripData = {
            ...(existing || {}),
            kodeTugas: kode,
            platNomor: plat,
            trip: trip,
            namaRute: resolvedNamaRute,
            tlc: resolvedTlc,
            vendor: vendor,
            driver1: finalDriver1,
            driverPhone: finalDriverPhone,
            driver2: finalDriver2,
            driver2Phone: finalDriver2Phone,
            jamBerangkat: resolvedJamBerangkat,
            targetSLAOutboundHours: targetSLA ? parseFloat(targetSLA) : masterInfo.targetSLAOutboundHours,
            targetSLARoundtripHours: masterInfo.targetSLARoundtripHours,
            totalAwb: (totalAwb !== null) ? totalAwb : (existing ? existing.totalAwb : null),
            jamSampaiAktual: resolvedJamSampai,
            alasan: resolvedAlasan,
            status: resolvedJamSampai ? 'COMPLETED' : (existing ? existing.status : 'ON PROGRESS'),
            inputBy: inputBy,
            shiftId: shiftId,
            updatedAt: new Date().toISOString()
        };
        if (!existing) {
            tripData.createdAt = new Date().toISOString();
        }

        // 2. Data Monitoring 4 Jam (otomatis slot OUT JKT999 pada slot jam berangkat)
        const allSlotKeys = this.getMonitoringSlotKeys();
        const existingMon = (this.getLocalStore('monitoring_4h') || []).find(m => (m.kodeTugas || m.id) === kode);
        const initialSlots = existingMon && existingMon.slots ? { ...existingMon.slots } : {};
        allSlotKeys.forEach(k => { if (initialSlots[k] === undefined) initialSlots[k] = null; });

        const depSlotIdx = this.getDepartureSlotIndex(tripData.jamBerangkat);
        const departureSlotKey = allSlotKeys[depSlotIdx] || '00:00';

        initialSlots[departureSlotKey] = {
            lokasi: "OUT JKT999",
            keterangan: "Keberangkatan Awal (Auto-Import Excel)",
            jenisUpdate: "Lokasi Normal",
            jamUpdateAktual: tripData.jamBerangkat,
            inputBy: inputBy,
            shiftId: shiftId,
            statusUpdate: "SUDAH UPDATE"
        };

        // Jika file Excel berisi kolom-kolom slot jam checkpoint 4H (H1 s/d H7)
        let lastFilledSlotKey = departureSlotKey;
        let lastFilledLokasi = "OUT JKT999";
        let lastFilledTime = tripData.jamBerangkat;
        let hasArrival = Boolean(tripData.jamSampaiAktual && !/^(kosong|belum|nihil|-|—)$/i.test(tripData.jamSampaiAktual));

        if (row.slots && typeof row.slots === 'object') {
            allSlotKeys.forEach(k => {
                const sData = row.slots[k];
                if (sData && typeof sData === 'object' && sData.lokasi) {
                    initialSlots[k] = {
                        lokasi: sData.lokasi,
                        keterangan: sData.keterangan || "Update dari Excel Monitoring 4H",
                        jenisUpdate: sData.jenisUpdate || "Lokasi Normal",
                        jamUpdateAktual: this.formatStandardDateTime(sData.jamUpdateAktual || tripData.jamBerangkat || new Date()),
                        inputBy: inputBy,
                        shiftId: shiftId,
                        statusUpdate: "SUDAH UPDATE"
                    };
                    lastFilledSlotKey = k;
                    lastFilledLokasi = sData.lokasi;
                    lastFilledTime = sData.jamUpdateAktual || lastFilledTime;

                    const locUp = String(sData.lokasi).toUpperCase().trim();
                    const isOut = locUp.startsWith('OUT') || locUp.includes('OUT JKT') || locUp.includes('BERANGKAT');
                    const isArr = !isOut && (/^IN(?:\s|$|[-:(])/.test(locUp) || locUp.includes('GATEWAY IN') || locUp.includes('GW IN') || locUp.includes('SAMPAI') || locUp.includes('TIBA') || sData.jenisUpdate === 'Sampai');
                    if (isArr) {
                        hasArrival = true;
                        // Jangan timpa jamSampaiAktual yang sudah ada eksplisit dari kolom JAM AKTUAL SAMPAI Excel
                        if (!hasExplicitExcelArrival && sData.jamUpdateAktual) {
                            tripData.jamSampaiAktual = this.formatStandardDateTime(sData.jamUpdateAktual);
                        }
                    }
                }
            });
        }

        if (hasArrival && tripData.jamSampaiAktual && !/^(kosong|belum|nihil|-|—)$/i.test(tripData.jamSampaiAktual)) {
            let arrSlotIdx = Math.max(depSlotIdx + 1, Math.min(depSlotIdx + 3, allSlotKeys.length - 1));
            const depD = this.parseStandardDate(tripData.jamBerangkat);
            const arrD = this.parseStandardDate(tripData.jamSampaiAktual);
            if (depD && arrD) {
                const depMidnight = new Date(depD.getFullYear(), depD.getMonth(), depD.getDate()).getTime();
                const arrMidnight = new Date(arrD.getFullYear(), arrD.getMonth(), arrD.getDate()).getTime();
                const dayDiff = Math.max(0, Math.min(6, Math.round((arrMidnight - depMidnight) / 86400000)));
                const computedIdx = (dayDiff * 6) + Math.floor(arrD.getHours() / 4);
                arrSlotIdx = Math.max(depSlotIdx + 1, Math.min(computedIdx, allSlotKeys.length - 1));
            }
            const arrKey = allSlotKeys[arrSlotIdx];
            const destCode = (tripData.tlc || 'GATEWAY').substring(0, 3).toUpperCase();
            // Jika ada slot arrival Excel lama yang berbeda timestamp, sinkronkan dengan jamSampaiAktual baru
            if (hasExplicitExcelArrival) {
                allSlotKeys.forEach(sk => {
                    const ex = initialSlots[sk];
                    if (ex && ex.jenisUpdate === 'Sampai' && String(ex.keterangan || '').includes('(Excel)') && sk !== arrKey) {
                        initialSlots[sk] = null;
                    }
                });
            }
            if (!initialSlots[arrKey] || hasExplicitExcelArrival) {
                initialSlots[arrKey] = {
                    lokasi: `IN ${destCode}`,
                    keterangan: "Armada Sampai Tujuan (Excel)",
                    jenisUpdate: "Sampai",
                    jamUpdateAktual: tripData.jamSampaiAktual,
                    inputBy: inputBy,
                    shiftId: shiftId,
                    statusUpdate: "COMPLETED"
                };
            }
            lastFilledSlotKey = arrKey;
            lastFilledLokasi = initialSlots[arrKey].lokasi;
            lastFilledTime = tripData.jamSampaiAktual;
            tripData.status = 'SUDAH SELESAI';
        }

        const slaDoc = {
            kodeTugas: kode,
            trip: tripData.trip,
            namaRute: tripData.namaRute,
            tlc: tripData.tlc,
            platNomor: tripData.platNomor,
            vendor: tripData.vendor,
            driver1: tripData.driver1,
            driverPhone: tripData.driverPhone,
            driver2: tripData.driver2,
            driver2Phone: tripData.driver2Phone,
            jamBerangkat: tripData.jamBerangkat,
            jamSampaiAktual: tripData.jamSampaiAktual,
            totalAwb: tripData.totalAwb,
            targetSLAHours: tripData.targetSLAOutboundHours,
            alasan: tripData.alasan || '',
            statusSla: (hasArrival || (tripData.jamSampaiAktual && tripData.jamSampaiAktual !== '-')) ? 'COMPLETED' : 'BERJALAN',
            inputBy: inputBy,
            shiftId: shiftId,
            updatedAt: new Date().toISOString()
        };

        const monDoc = {
            ...(existingMon || {}),
            kodeTugas: kode,
            trip: tripData.trip,
            namaRute: tripData.namaRute,
            tlc: tripData.tlc,
            platNomor: tripData.platNomor,
            vendor: tripData.vendor,
            driver1: tripData.driver1,
            driverPhone: tripData.driverPhone,
            driver2: tripData.driver2,
            driver2Phone: tripData.driver2Phone,
            jamBerangkat: tripData.jamBerangkat,
            jamSampaiAktual: tripData.jamSampaiAktual,
            totalAwb: tripData.totalAwb,
            slots: initialSlots,
            lastUpdateSlot: lastFilledSlotKey,
            lastUpdateLokasi: lastFilledLokasi,
            lastUpdateTime: lastFilledTime,
            lastUpdateBy: inputBy,
            statusPerjalanan: hasArrival ? "COMPLETED" : "ON PROGRESS",
            updatedAt: new Date().toISOString()
        };

        // ⚡ ATOMIC WRITEBATCH: Simpan ke semua 3 koleksi SSOT (incoming, sla_outbound, monitoring_4h) secara atomik
        await this.commitAtomicBatch([
            { type: 'set', colName: 'incoming', docId: kode, data: tripData, merge: true },
            { type: 'set', colName: 'sla_outbound', docId: kode, data: slaDoc, merge: true },
            { type: 'set', colName: 'monitoring_4h', docId: kode, data: monDoc, merge: true }
        ]);

        // Backup ke trip_archive.php di latar belakang jika sudah selesai
        if (hasArrival) {
            this.saveTripsBatchToHostingArchive([{
                kodeTugas: kode,
                incoming: tripData,
                sla_outbound: slaDoc,
                monitoring_4h: monDoc
            }], false).catch(() => { });
        }

        return tripData;
    },

    /**
     * ⚡ HYBRID SMART BULK EXCEL IMPORT ENGINE (v5 — Anti-Quota-Exhaustion & 100% Akurat)
     * - Baris COMPLETED (sudah sampai) yang belum ada di live Firestore -> langsung ke Database Hosting cPanel (trip_archive.php) dengan 0 Firestore Writes!
     * - Baris ON PROGRESS / live Firestore -> ditulis ke Cloud Firestore dalam batch kecil (10 trip = 30 dok, timeout 30s, auto-split retry 5+5, jeda 180ms).
     * - Circuit Breaker Kuota Firestore: jika kuota harian Firebase Spark (20.000 writes/hari) habis atau Firestore timeout,
     *   otomatis diamankan terverifikasi ke Database Hosting cPanel (requireServerAck) agar 0 data hilang & tetap tampil di seluruh menu!
     */
    async importTripsBatchFromExcel(rows = [], options = { upsert: true }, onProgress = null) {
        if (!Array.isArray(rows) || rows.length === 0) {
            return { successCount: 0, errorCount: 0, errors: [], failedRows: [], firestoreCount: 0, hostingDirectCount: 0, hostingFallbackCount: 0 };
        }
        if (!navigator.onLine) {
            throw new Error('Tidak ada koneksi internet. Import Excel membutuhkan koneksi ke server.');
        }

        const canUseHosting = typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http');
        if (!window.db && !canUseHosting) {
            throw new Error('Database Cloud Firestore belum terhubung.');
        }

        const FIRESTORE_TRIPS_PER_BATCH = 10; // 10 trip x 3 koleksi = 30 ops/commit (selesai 1-3 detik, anti-timeout!)
        let successCount = 0;
        let errorCount = 0;
        let firestoreCount = 0;
        let hostingDirectCount = 0;
        let hostingFallbackCount = 0;
        const errors = [];
        const failedRows = [];
        const completedMirrorBundles = [];

        // Gabungkan sla_outbound + incoming agar cek existing tetap akurat di menu Report (yang tidak subscribe incoming)
        const existingIncMap = new Map();
        (this.getLocalStore('sla_outbound') || []).forEach(i => { if (i && (i.kodeTugas || i.id)) existingIncMap.set(i.kodeTugas || i.id, i); });
        (this.getLocalStore('incoming') || []).forEach(i => { if (i && (i.kodeTugas || i.id)) existingIncMap.set(i.kodeTugas || i.id, i); });
        const existingMonMap = new Map((this.getLocalStore('monitoring_4h') || []).map(m => [m.kodeTugas || m.id, m]));

        // Lacak kode tugas yang benar-benar ada di live Firestore (bukan hanya di arsip Hosting)
        const liveFirestoreKeys = new Set();
        if (this._sharedListeners) {
            ['incoming', 'sla_outbound', 'monitoring_4h'].forEach(col => {
                const raw = this._sharedListeners[col] && this._sharedListeners[col].rawFirestoreDocs;
                if (Array.isArray(raw)) {
                    raw.forEach(d => {
                        const k = d && (d.kodeTugas || d.id);
                        if (k) liveFirestoreKeys.add(String(k).trim());
                    });
                }
            });
        }

        const allSlotKeys = this.getMonitoringSlotKeys();
        const shiftId = this.getActiveShiftId();
        const defaultInputBy = sessionStorage.getItem('jnt_active_username') || 'Operator';

        const directHostingItems = [];
        const firestoreItems = [];

        for (let idx = 0; idx < rows.length; idx++) {
            const row = rows[idx];
            const absRowNum = idx + 1;
            try {
                if (!row || !row.kodeTugas) {
                    throw new Error(`Baris ${absRowNum}: Kode Tugas kosong.`);
                }
                const kode = String(row.kodeTugas).trim();
                this._unmarkTripAsDeleted(kode);

                const existing = existingIncMap.get(kode);
                if (existing && !options.upsert) {
                    throw new Error(`Baris ${absRowNum} (${kode}): Sudah terdaftar di sistem.`);
                }

                const plat = String(row.platNomor || '-').trim();
                const trip = this.normalizeKontainerToFuso(String(row.trip || row.rute || row.namaRute || row.tlc || 'JKT - SUB').trim());
                const vendor = this.normalizeVendorName(String(row.vendor || '').trim(), plat);

                const rawDriver = String(row.driver1 || row.driver || '-').trim();
                const explicitPhone = String(row.driverPhone || row.noHpDriver || row.phone || '').trim();
                const d1Info = this.extractDriverAndPhone(rawDriver, explicitPhone);

                const rawDriver2 = String(row.driver2 || d1Info.driver2 || '').trim();
                const explicitPhone2 = String(row.driver2Phone || d1Info.driver2Phone || '').trim();
                const d2Info = rawDriver2 ? this.extractDriverAndPhone(rawDriver2, explicitPhone2) : { driver1: '', driverPhone: '' };
                const driver2 = d2Info.driver1 !== '-' ? d2Info.driver1 : '';
                const driver2Phone = d2Info.driverPhone || '';

                const jamBerangkat = String(row.jamBerangkat || row.waktuBerangkat || '').trim();
                const targetSLA = row.targetSLA || row.targetSLAOutboundHours || null;
                let jamSampai = String(row.jamSampai || row.jamSampaiAktual || '').trim();
                if (/^(kosong|belum|nihil|-|—|null|undefined|n\/a)$/i.test(jamSampai)) {
                    jamSampai = '';
                }

                const rawAwb = (row.totalAwb !== undefined && row.totalAwb !== null) ? row.totalAwb : (row.awb || row.jumlahAwb || row.total_awb || null);
                let totalAwb = null;
                if (rawAwb !== null && rawAwb !== undefined && rawAwb !== '') {
                    if (typeof rawAwb === 'number') {
                        totalAwb = Math.round(rawAwb);
                    } else {
                        const s = String(rawAwb).replace(/\s+/g, '');
                        const cleanDigits = (/^\d{1,3}([.,]\d{3})+$/.test(s)) ? s.replace(/[.,]/g, '') : s.replace(/[^\d]/g, '');
                        const n = parseInt(cleanDigits, 10);
                        if (!isNaN(n) && n > 0) totalAwb = n;
                    }
                }

                const inputBy = row.inputBy || defaultInputBy;
                const masterInfo = await this.lookupTripMaster(trip || row.tlc);
                const nowIso = new Date().toISOString();
                const resolvedJamBerangkat = jamBerangkat ? this.formatStandardDateTime(jamBerangkat) : (existing ? existing.jamBerangkat : this.formatStandardDateTime());
                const hasExplicitExcelArrival = Boolean(jamSampai);
                const resolvedJamSampaiRaw = hasExplicitExcelArrival ? this.formatStandardDateTime(jamSampai) : (existing ? existing.jamSampaiAktual : '');
                const resolvedJamSampai = resolvedJamSampaiRaw
                    ? this.normalizeArrivalAgainstDeparture(resolvedJamBerangkat, resolvedJamSampaiRaw, targetSLA ? parseFloat(targetSLA) : masterInfo.targetSLAOutboundHours)
                    : '';
                const resolvedTlc = (row.tlc && row.tlc !== '-')
                    ? this.normalizeKontainerToFuso(row.tlc)
                    : (/\b(CDD|FUSO|KONTAINER|CONTAINER)\b/i.test(trip) ? this.normalizeKontainerToFuso(trip) : (masterInfo.tlc || trip.substring(0, 3).toUpperCase()));
                const resolvedNamaRute = (row.namaRute && row.namaRute !== '-') ? row.namaRute : (masterInfo.rute || trip);
                const resolvedAlasan = (row.alasan !== undefined && row.alasan !== null && String(row.alasan).trim() !== '')
                    ? String(row.alasan).trim()
                    : (existing ? (existing.alasan || '') : '');
                const finalDriver1 = (d1Info.driver1 && d1Info.driver1 !== '-') ? d1Info.driver1 : (existing && existing.driver1 ? existing.driver1 : '-');
                const finalDriverPhone = d1Info.driverPhone || (existing ? (existing.driverPhone || '') : '');
                const finalDriver2 = driver2 || (existing ? (existing.driver2 || '') : '');
                const finalDriver2Phone = driver2Phone || (existing ? (existing.driver2Phone || '') : '');

                const tripData = {
                    ...(existing || {}),
                    kodeTugas: kode,
                    platNomor: plat,
                    trip: trip,
                    namaRute: resolvedNamaRute,
                    tlc: resolvedTlc,
                    vendor: vendor,
                    driver1: finalDriver1,
                    driverPhone: finalDriverPhone,
                    driver2: finalDriver2,
                    driver2Phone: finalDriver2Phone,
                    jamBerangkat: resolvedJamBerangkat,
                    targetSLAOutboundHours: targetSLA ? parseFloat(targetSLA) : masterInfo.targetSLAOutboundHours,
                    targetSLARoundtripHours: masterInfo.targetSLARoundtripHours,
                    totalAwb: (totalAwb !== null) ? totalAwb : (existing ? existing.totalAwb : null),
                    jamSampaiAktual: resolvedJamSampai,
                    alasan: resolvedAlasan,
                    status: resolvedJamSampai ? 'COMPLETED' : (existing ? existing.status : 'ON PROGRESS'),
                    inputBy: inputBy,
                    shiftId: shiftId,
                    updatedAt: nowIso
                };
                if (!existing) tripData.createdAt = nowIso;

                const existingMon = existingMonMap.get(kode);
                const initialSlots = existingMon && existingMon.slots ? { ...existingMon.slots } : {};
                allSlotKeys.forEach(k => { if (initialSlots[k] === undefined) initialSlots[k] = null; });

                const depSlotIdx = this.getDepartureSlotIndex(tripData.jamBerangkat);
                const departureSlotKey = allSlotKeys[depSlotIdx] || '00:00';

                initialSlots[departureSlotKey] = {
                    lokasi: "OUT JKT999",
                    keterangan: "Keberangkatan Awal (Auto-Import Excel)",
                    jenisUpdate: "Lokasi Normal",
                    jamUpdateAktual: tripData.jamBerangkat,
                    inputBy: inputBy,
                    shiftId: shiftId,
                    statusUpdate: "SUDAH UPDATE"
                };

                let lastFilledSlotKey = departureSlotKey;
                let lastFilledLokasi = "OUT JKT999";
                let lastFilledTime = tripData.jamBerangkat;
                let hasArrival = Boolean(tripData.jamSampaiAktual && !/^(kosong|belum|nihil|-|—)$/i.test(tripData.jamSampaiAktual));

                if (row.slots && typeof row.slots === 'object') {
                    allSlotKeys.forEach(k => {
                        const sData = row.slots[k];
                        if (sData && typeof sData === 'object' && sData.lokasi) {
                            initialSlots[k] = {
                                lokasi: sData.lokasi,
                                keterangan: sData.keterangan || "Update dari Excel Monitoring 4H",
                                jenisUpdate: sData.jenisUpdate || "Lokasi Normal",
                                jamUpdateAktual: this.formatStandardDateTime(sData.jamUpdateAktual || tripData.jamBerangkat || new Date()),
                                inputBy: inputBy,
                                shiftId: shiftId,
                                statusUpdate: "SUDAH UPDATE"
                            };
                            lastFilledSlotKey = k;
                            lastFilledLokasi = sData.lokasi;
                            lastFilledTime = sData.jamUpdateAktual || lastFilledTime;

                            const locUp = String(sData.lokasi).toUpperCase().trim();
                            const isOut = locUp.startsWith('OUT') || locUp.includes('OUT JKT') || locUp.includes('BERANGKAT');
                            const isArr = !isOut && (/^IN(?:\s|$|[-:(])/.test(locUp) || locUp.includes('GATEWAY IN') || locUp.includes('GW IN') || locUp.includes('SAMPAI') || locUp.includes('TIBA') || sData.jenisUpdate === 'Sampai');
                            if (isArr) {
                                hasArrival = true;
                                // Jangan timpa jamSampaiAktual yang sudah ada eksplisit dari kolom JAM AKTUAL SAMPAI Excel
                                if (!hasExplicitExcelArrival && sData.jamUpdateAktual) {
                                    tripData.jamSampaiAktual = this.formatStandardDateTime(sData.jamUpdateAktual);
                                }
                            }
                        }
                    });
                }

                if (hasArrival && tripData.jamSampaiAktual && !/^(kosong|belum|nihil|-|—)$/i.test(tripData.jamSampaiAktual)) {
                    let arrSlotIdx = Math.max(depSlotIdx + 1, Math.min(depSlotIdx + 3, allSlotKeys.length - 1));
                    const depD = this.parseStandardDate(tripData.jamBerangkat);
                    const arrD = this.parseStandardDate(tripData.jamSampaiAktual);
                    if (depD && arrD) {
                        const depMidnight = new Date(depD.getFullYear(), depD.getMonth(), depD.getDate()).getTime();
                        const arrMidnight = new Date(arrD.getFullYear(), arrD.getMonth(), arrD.getDate()).getTime();
                        const dayDiff = Math.max(0, Math.min(6, Math.round((arrMidnight - depMidnight) / 86400000)));
                        const computedIdx = (dayDiff * 6) + Math.floor(arrD.getHours() / 4);
                        arrSlotIdx = Math.max(depSlotIdx + 1, Math.min(computedIdx, allSlotKeys.length - 1));
                    }
                    const arrKey = allSlotKeys[arrSlotIdx];
                    const destCode = (tripData.tlc || 'GATEWAY').substring(0, 3).toUpperCase();
                    if (hasExplicitExcelArrival) {
                        allSlotKeys.forEach(sk => {
                            const ex = initialSlots[sk];
                            if (ex && ex.jenisUpdate === 'Sampai' && String(ex.keterangan || '').includes('(Excel)') && sk !== arrKey) {
                                initialSlots[sk] = null;
                            }
                        });
                    }
                    if (!initialSlots[arrKey] || hasExplicitExcelArrival) {
                        initialSlots[arrKey] = {
                            lokasi: `IN ${destCode}`,
                            keterangan: "Armada Sampai Tujuan (Excel)",
                            jenisUpdate: "Sampai",
                            jamUpdateAktual: tripData.jamSampaiAktual,
                            inputBy: inputBy,
                            shiftId: shiftId,
                            statusUpdate: "COMPLETED"
                        };
                    }
                    lastFilledSlotKey = arrKey;
                    lastFilledLokasi = initialSlots[arrKey].lokasi;
                    lastFilledTime = tripData.jamSampaiAktual;
                    tripData.status = 'SUDAH SELESAI';
                }

                const slaDoc = {
                    kodeTugas: kode,
                    trip: tripData.trip,
                    namaRute: tripData.namaRute,
                    tlc: tripData.tlc,
                    platNomor: tripData.platNomor,
                    vendor: tripData.vendor,
                    driver1: tripData.driver1,
                    driverPhone: tripData.driverPhone,
                    driver2: tripData.driver2,
                    driver2Phone: tripData.driver2Phone,
                    jamBerangkat: tripData.jamBerangkat,
                    jamSampaiAktual: tripData.jamSampaiAktual,
                    totalAwb: tripData.totalAwb,
                    targetSLAHours: tripData.targetSLAOutboundHours,
                    alasan: tripData.alasan || '',
                    statusSla: (hasArrival || (tripData.jamSampaiAktual && tripData.jamSampaiAktual !== '-')) ? 'COMPLETED' : 'BERJALAN',
                    inputBy: inputBy,
                    shiftId: shiftId,
                    updatedAt: nowIso
                };

                const monDoc = {
                    ...(existingMon || {}),
                    kodeTugas: kode,
                    trip: tripData.trip,
                    namaRute: tripData.namaRute,
                    tlc: tripData.tlc,
                    platNomor: tripData.platNomor,
                    vendor: tripData.vendor,
                    driver1: tripData.driver1,
                    driverPhone: tripData.driverPhone,
                    driver2: tripData.driver2,
                    driver2Phone: tripData.driver2Phone,
                    jamBerangkat: tripData.jamBerangkat,
                    jamSampaiAktual: tripData.jamSampaiAktual,
                    totalAwb: tripData.totalAwb,
                    slots: initialSlots,
                    lastUpdateSlot: lastFilledSlotKey,
                    lastUpdateLokasi: lastFilledLokasi,
                    lastUpdateTime: lastFilledTime,
                    lastUpdateBy: inputBy,
                    statusPerjalanan: hasArrival ? "COMPLETED" : "ON PROGRESS",
                    updatedAt: nowIso
                };

                const itemBundle = {
                    kodeTugas: kode,
                    incoming: tripData,
                    sla_outbound: slaDoc,
                    monitoring_4h: monDoc
                };
                const itemOps = [
                    { type: 'set', colName: 'incoming', docId: kode, data: tripData, merge: true },
                    { type: 'set', colName: 'sla_outbound', docId: kode, data: slaDoc, merge: true },
                    { type: 'set', colName: 'monitoring_4h', docId: kode, data: monDoc, merge: true }
                ];

                const prepared = {
                    row,
                    kode,
                    hasArrival,
                    isLiveInFirestore: liveFirestoreKeys.has(kode),
                    ops: itemOps,
                    bundle: itemBundle
                };

                // ⚡ SMART HYBRID ROUTING:
                // Trip yang SUDAH SELESAI (COMPLETED) & tidak sedang aktif di Firestore live langsung disimpan ke Hosting cPanel (0 Firestore Write!)
                if (canUseHosting && hasArrival && !prepared.isLiveInFirestore) {
                    directHostingItems.push(prepared);
                } else {
                    firestoreItems.push(prepared);
                }
            } catch (rowErr) {
                errorCount++;
                errors.push(rowErr.message || String(rowErr));
                failedRows.push(row);
            }
        }

        // 1. Proses jalur cepat Hosting cPanel untuk seluruh baris COMPLETED (1x atomic POST, 0 kuota Firestore!)
        if (directHostingItems.length > 0) {
            const hostingSaved = await this.saveTripsBatchToHostingArchive(
                directHostingItems.map(it => it.bundle),
                false,
                { requireServerAck: true }
            );
            if (hostingSaved) {
                successCount += directHostingItems.length;
                hostingDirectCount += directHostingItems.length;
            } else {
                // Jika endpoint Hosting tidak tersedia (mis. localhost tanpa PHP), alihkan ke jalur Firestore
                firestoreItems.push(...directHostingItems);
            }
        }

        // 2. Proses jalur Cloud Firestore (ON PROGRESS / live update) dengan batch kecil @10 trip + retry sub-batch + Circuit Breaker Kuota!
        const isQuotaOrTimeoutErr = (msg) => /resource[-_\s]?exhausted|quota|tidak merespons|deadline[-_\s]?exceeded|unavailable|network|timed?\s*out/i.test(String(msg || ''));
        const isPermDeniedErr = (msg) => /permission[-_\s]?denied|akses ditolak|unauthorized|unauthenticated/i.test(String(msg || ''));

        const fallbackItemsToHosting = async (items, reasonMsg) => {
            if (!Array.isArray(items) || items.length === 0) return;
            if (canUseHosting) {
                const flaggedBundles = items.map(it => ({
                    kodeTugas: it.kode,
                    incoming: { ...it.bundle.incoming, _pendingFirestoreSync: true },
                    sla_outbound: { ...it.bundle.sla_outbound, _pendingFirestoreSync: true },
                    monitoring_4h: { ...it.bundle.monitoring_4h, _pendingFirestoreSync: true }
                }));
                const savedFallback = await this.saveTripsBatchToHostingArchive(
                    flaggedBundles,
                    false,
                    { requireServerAck: true }
                );
                if (savedFallback) {
                    successCount += items.length;
                    hostingFallbackCount += items.length;
                    return;
                }
            }
            errorCount += items.length;
            const friendlyReason = /resource[-_\s]?exhausted|quota/i.test(String(reasonMsg || ''))
                ? 'Kuota harian Firebase Spark (20.000 write/hari) habis dan Hosting cPanel tidak terjangkau.'
                : `Gagal menulis ke Cloud Firestore (${reasonMsg}) dan Hosting cPanel tidak terjangkau.`;
            errors.push(friendlyReason);
            failedRows.push(...items.map(it => it.row));
        };

        const commitFirestoreSubBatch = async (subItems) => {
            if (!subItems || subItems.length === 0) return;

            // Jika Circuit Breaker kuota Firestore sedang aktif (baru saja timeout/quota-exceeded), langsung amankan ke Hosting tanpa menunggu 30 detik lagi!
            if (this._firestoreWriteCircuitOpenUntil && Date.now() < this._firestoreWriteCircuitOpenUntil && canUseHosting) {
                await fallbackItemsToHosting(subItems, 'Firestore write circuit breaker aktif (kuota penuh / timeout)');
                return;
            }
            if (!window.db) {
                await fallbackItemsToHosting(subItems, 'Cloud Firestore belum terhubung');
                return;
            }

            const flatOps = [];
            subItems.forEach(it => flatOps.push(...it.ops));

            try {
                // Gunakan timeout 22s pada batch kecil agar jika kuota Spark habis tidak menunggu terlalu lama
                await this.commitAtomicBatch(flatOps, subItems.length <= 5 ? 20000 : 30000);
                successCount += subItems.length;
                firestoreCount += subItems.length;
                subItems.forEach(it => {
                    if (it.hasArrival) completedMirrorBundles.push(it.bundle);
                });
            } catch (err) {
                const msg = String((err && err.message) || err || '');
                const isPerm = isPermDeniedErr(msg);
                const isExplicitQuota = /resource[-_\s]?exhausted|quota/i.test(msg);

                if (isPerm) {
                    errorCount += subItems.length;
                    errors.push(`Akses ditolak Firestore: ${msg}`);
                    failedRows.push(...subItems.map(it => it.row));
                    return;
                }

                // Jika bukan kuota eksplisit & batch masih > 5 trip, pecah sekali menjadi 2 sub-batch kecil (5 + 5)
                if (!isExplicitQuota && subItems.length > 5) {
                    const mid = Math.ceil(subItems.length / 2);
                    await commitFirestoreSubBatch(subItems.slice(0, mid));
                    await commitFirestoreSubBatch(subItems.slice(mid));
                    return;
                }

                // Jika gagal karena kuota habis atau timeout bahkan pada batch kecil (<=5 trip), buka Circuit Breaker 3 menit & amankan ke Hosting!
                if (isQuotaOrTimeoutErr(msg)) {
                    this._firestoreWriteCircuitOpenUntil = Date.now() + 180000;
                    await fallbackItemsToHosting(subItems, msg);
                    return;
                }

                errorCount += subItems.length;
                errors.push(`Gagal menulis ke Firestore: ${msg}`);
                failedRows.push(...subItems.map(it => it.row));
            }
        };

        for (let start = 0; start < firestoreItems.length; start += FIRESTORE_TRIPS_PER_BATCH) {
            const subItems = firestoreItems.slice(start, start + FIRESTORE_TRIPS_PER_BATCH);
            await commitFirestoreSubBatch(subItems);

            // Beri jeda pacing 180ms antar batch Firestore agar WriteStream tidak macet pada upload ribuan baris
            const circuitOpen = this._firestoreWriteCircuitOpenUntil && Date.now() < this._firestoreWriteCircuitOpenUntil;
            if (!circuitOpen && (start + FIRESTORE_TRIPS_PER_BATCH) < firestoreItems.length) {
                await new Promise(r => setTimeout(r, 180));
            }

            if (typeof onProgress === 'function') {
                onProgress({
                    processed: Math.min(directHostingItems.length + start + subItems.length, rows.length),
                    total: rows.length,
                    successCount,
                    errorCount
                });
            }
        }

        if (completedMirrorBundles.length > 0 && canUseHosting) {
            await this.saveTripsBatchToHostingArchive(completedMirrorBundles, false).catch(() => { });
        }

        return { successCount, errorCount, errors, failedRows, firestoreCount, hostingDirectCount, hostingFallbackCount };
    },

    // ----------------------------------------------------
    // 4. SLA MONITORING 3-TAB ENGINE
    // ----------------------------------------------------
    subscribeSLAOutbound(callback) {
        let slaCache = this.getLocalStore('sla_outbound') || [];
        let incCache = this.getLocalStore('incoming') || [];
        let monCache = this.getLocalStore('monitoring_4h') || [];

        const DEMO_TRIP_IDS = new Set([
            'DBGX2610020001', 'DBGX2610020002', 'DBGX2610020003',
            'DBGX2610020004', 'DBGX2610020005', 'DBGX2610020006',
            '4234234', 'DBDBDBDB'
        ]);

        const isReturnTripItem = (item, k) => {
            return Boolean(
                item.tripType === 'RETURN' ||
                item.isBalikan ||
                String(k || '').toUpperCase().includes('-RET') ||
                String(item.trip || item.namaRute || '').toUpperCase().startsWith('BALIKAN')
            );
        };

        const emitMergedSLA = () => {
            const mergedMap = new Map();
            const deletedSet = this._getDeletedTripIdsSet();

            // 1. Gabungkan dari incoming
            incCache.forEach(item => {
                if (!item) return;
                const k = String(item.kodeTugas || item.id || '').trim();
                if (k && !DEMO_TRIP_IDS.has(k) && !deletedSet.has(k) && !isReturnTripItem(item, k) && (item.jamBerangkat || item.trip || item.platNomor)) {
                    mergedMap.set(k, { ...item });
                }
            });

            // 2. Gabungkan dari monitoring_4h (agar trip yang ada di Monitoring 4 Jam 100% muncul juga di SLA Vendor & Dashboard!)
            monCache.forEach(item => {
                if (!item) return;
                const k = String(item.kodeTugas || item.id || '').trim();
                if (k && !DEMO_TRIP_IDS.has(k) && !deletedSet.has(k) && !isReturnTripItem(item, k) && (item.jamBerangkat || item.trip || item.platNomor || mergedMap.has(k))) {
                    const existing = mergedMap.get(k) || {};
                    mergedMap.set(k, { ...item, ...existing, slots: item.slots || existing.slots || {} });
                }
            });

            // 3. Gabungkan dari sla_outbound
            slaCache.forEach(item => {
                if (!item) return;
                const k = String(item.kodeTugas || item.id || '').trim();
                if (k && !DEMO_TRIP_IDS.has(k) && !deletedSet.has(k) && !isReturnTripItem(item, k) && (item.jamBerangkat || item.trip || item.platNomor || mergedMap.has(k))) {
                    const existing = mergedMap.get(k) || {};
                    mergedMap.set(k, { ...existing, ...item });
                }
            });

            const monMap = new Map();
            monCache.forEach(m => {
                if (!m) return;
                const k = m.kodeTugas || m.id;
                if (k && !DEMO_TRIP_IDS.has(k)) monMap.set(k, m);
            });

            const resultList = Array.from(mergedMap.values()).map(item => {
                item.vendor = this.resolveTripVendor(item);
                if (!item.driverPhone && item.driver1) {
                    const ext = this.extractDriverAndPhone(item.driver1, '');
                    if (ext.driverPhone) {
                        item.driverPhone = ext.driverPhone;
                        item.driver1 = ext.driver1;
                    }
                }

                // 1. Bersihkan nilai literal "KOSONG" / "ONROAD" atau teks invalid dari jamSampaiAktual
                if (item.jamSampaiAktual && /^(kosong|belum|nihil|onroad|on\s*road|-|—|null|undefined|n\/a)$/i.test(String(item.jamSampaiAktual).trim())) {
                    item.jamSampaiAktual = '';
                }

                const k = item.kodeTugas || item.id;
                const mon = monMap.get(k);

                // 2. Auto-heal kedatangan dari monitoring_4h jika jamSampaiAktual belum terisi
                if ((!item.jamSampaiAktual || item.jamSampaiAktual === '-') && mon && mon.slots) {
                    const slotKeys = Object.keys(mon.slots);
                    for (const sk of slotKeys) {
                        const s = mon.slots[sk];
                        if (s && s.lokasi) {
                            const uLoc = String(s.lokasi).toUpperCase().trim();
                            const isOut = uLoc.startsWith('OUT') || uLoc.includes('OUT JKT') || uLoc.includes('BERANGKAT');
                            const isArr = !isOut && (/^IN(?:\s|$|[-:(])/.test(uLoc) || uLoc.includes('GATEWAY IN') || uLoc.includes('GW IN') || uLoc.includes('SAMPAI') || uLoc.includes('TIBA') || s.jenisUpdate === 'Sampai');
                            if (isArr) {
                                item.jamSampaiAktual = s.jamUpdateAktual || mon.lastUpdateTime || '';
                                break;
                            }
                        }
                    }
                }

                // 3. Normalisasi Target SLA Rute Resmi & tanggal jamSampaiAktual terhadap jamBerangkat
                const targetH = this.resolveEffectiveTargetSLAHours(item);
                item.targetSLAHours = targetH;
                item.targetSLAOutboundHours = targetH;
                if (item.jamSampaiAktual) {
                    item.jamSampaiAktual = this.normalizeArrivalAgainstDeparture(
                        item.jamBerangkat,
                        item.jamSampaiAktual,
                        targetH,
                        mon ? mon.slots : null
                    );
                }

                // 4. Hitung statusSla & lateMinutes secara akurat dan konsisten
                if (item.jamSampaiAktual && window.SLACountdownEngine) {
                    const depD = window.SLACountdownEngine.parseTimestamp(item.jamBerangkat);
                    const arrD = window.SLACountdownEngine.parseTimestamp(item.jamSampaiAktual);
                    if (depD && arrD) {
                        const durMin = Math.max(0, Math.round((arrD.getTime() - depD.getTime()) / 60000));
                        const targetMin = Math.round(targetH * 60);
                        const lateMin = Math.max(0, durMin - targetMin);
                        item.durasiBerangkatMinutes = durMin;
                        item.lateMinutes = lateMin;
                        if (item.statusSla !== 'KENDALA') {
                            item.statusSla = lateMin > 0 ? 'LATE' : 'ON TIME';
                        }
                    }
                }

                // 5. Auto-heal Total AWB jika belum terisi di sla_outbound
                if (!item.totalAwb && mon && mon.totalAwb) {
                    item.totalAwb = mon.totalAwb;
                }

                return item;
            });
            this.saveLocalStore('sla_outbound', resultList);
            callback(this.filterListByActiveVendorScope('sla_outbound', resultList));
        };

        let slaEmitTimer = null;
        const scheduleEmitSLA = (immediate = false) => {
            if (slaEmitTimer) clearTimeout(slaEmitTimer);
            if (immediate) {
                emitMergedSLA();
            } else {
                slaEmitTimer = setTimeout(emitMergedSLA, 30);
            }
        };

        // 1. Emit data cache seketika (0ms render)
        scheduleEmitSLA(true);

        const localHandler = (ev) => {
            const col = ev && ev.detail && (ev.detail.collection || ev.detail.colName);
            if (col && col !== 'sla_outbound' && col !== 'incoming' && col !== 'monitoring_4h') return;
            slaCache = this.getLocalStore('sla_outbound') || [];
            incCache = this.getLocalStore('incoming') || [];
            monCache = this.getLocalStore('monitoring_4h') || [];
            scheduleEmitSLA(false);
        };
        window.addEventListener('jnt_data_updated', localHandler);

        // ⚡ KUOTA OPTIMIZATION: Cukup buka 1 listener onSnapshot ('sla_outbound') — memangkas 67% Read di Dashboard & 50% di SLA Vendor!
        // Data incoming & monitoring_4h tetap digabung dari Cache Lokal / Arsip Hosting tanpa membuka 2 listener penuh tambahan.
        const unsubSla = this._attachSharedSnapshot('sla_outbound', (docs) => {
            slaCache = docs;
            incCache = this.getLocalStore('incoming') || [];
            monCache = this.getLocalStore('monitoring_4h') || [];
            scheduleEmitSLA(false);
        });

        return () => {
            window.removeEventListener('jnt_data_updated', localHandler);
            if (typeof unsubSla === 'function') unsubSla();
        };
    },

    async saveSLAOutbound(kodeTugas, updateObj) {
        const shiftId = this.getActiveShiftId();
        const existingOut = (this.getLocalStore('sla_outbound') || []).find(s => (s.kodeTugas || s.id) === kodeTugas) || {};
        const payload = { ...updateObj, shiftId: shiftId };

        // Kunci Target SLA saat armada dikonfirmasi tiba agar perubahan estimasi di kemudian hari tidak mengubah riwayatnya
        if (updateObj.jamSampaiAktual) {
            const lockedOut = existingOut.lockedTargetSLAHours
                || updateObj.lockedTargetSLAHours
                || updateObj.targetSLAHours
                || this.resolveEffectiveTargetSLAHours({ ...existingOut, ...updateObj, jamSampaiAktual: '', statusPerjalanan: 'ON PROGRESS', statusSla: 'ON PROGRESS' });
            payload.lockedTargetSLAHours = lockedOut;
            payload.targetSLAHours = lockedOut;
        }

        await this.saveDoc('sla_outbound', kodeTugas, payload, true);
        await this.recalculateSLARoundtrip(kodeTugas);

        // Synchronize SLA Outbound update -> Monitoring 4H & Incoming
        if (updateObj.jamSampaiAktual) {
            const monUpdated = await this.saveDoc('monitoring_4h', kodeTugas, {
                statusPerjalanan: 'COMPLETED',
                lastUpdateTime: updateObj.jamSampaiAktual,
                jamSampaiAktual: updateObj.jamSampaiAktual,
                lockedTargetSLAHours: payload.lockedTargetSLAHours
            }, true);
            const incUpdated = await this.saveDoc('incoming', kodeTugas, {
                status: 'SUDAH SELESAI',
                jamSampaiAktual: updateObj.jamSampaiAktual,
                lockedTargetSLAHours: payload.lockedTargetSLAHours
            }, true);
            const slaFull = (this.getLocalStore('sla_outbound') || []).find(s => (s.kodeTugas || s.id) === kodeTugas) || { kodeTugas, ...updateObj };
            // Arsipkan trip yang sudah selesai ke hosting cPanel (trip_archive.php) tanpa menghapus dari Firestore
            this.saveTripsBatchToHostingArchive([{
                kodeTugas,
                incoming: incUpdated,
                sla_outbound: slaFull,
                monitoring_4h: monUpdated
            }], false).catch(() => { });
        }

        await this.logAuditEvent({
            waktu: this.formatStandardDateTime(),
            operator: updateObj.inputBy || sessionStorage.getItem('jnt_active_username') || "Farizs Hakim",
            shiftId: shiftId,
            modul: "SLA Vendor",
            kodeTugas: kodeTugas,
            aktivitas: `Update Jam Sampai Gateway (${updateObj.jamSampaiAktual || '-'}) Status: ${updateObj.statusSla}`
        });
    },

    async deleteSLAOutbound(kodeTugas) {
        if (!kodeTugas) throw new Error('kodeTugas tidak boleh kosong');
        const shiftId = this.getActiveShiftId();
        // Cascade delete dari semua 5 collection trip
        await this.deleteTripCascade(kodeTugas, true);
        await this.logAuditEvent({
            waktu: this.formatStandardDateTime(),
            operator: sessionStorage.getItem('jnt_active_username') || 'Operator',
            shiftId: shiftId,
            modul: 'SLA Vendor',
            kodeTugas: kodeTugas,
            aktivitas: `Hapus Data Keberangkatan & SLA (Cascade Delete)`
        });
    },

    subscribeSLAReturn(callback) {
        return this.createSub('sla_return', callback);
    },

    /**
     * Validasi Anti-Double-Input Armada Balikan (Single Source of Truth untuk UI & Service).
     * Mengembalikan { isDuplicate, type, reason, existing }.
     */
    checkDuplicateReturnTrip({ kodeBalikan = '', kodeAsal = '', platNomor = '' } = {}) {
        const cleanRet = String(kodeBalikan || '').trim().toUpperCase();
        const cleanAsal = String(kodeAsal || '').trim().toUpperCase();
        const cleanPlat = String(platNomor || '').replace(/\s+/g, '').toUpperCase();
        const allReturns = this.getLocalStore('sla_return') || [];

        const isReturnActive = (r) => {
            if (!r) return false;
            const rawArr = r.jamSampaiJKT999 || r.jamSampaiAktual || '';
            const hasArr = Boolean(rawArr && !/^(kosong|belum|nihil|onroad|on\s*road|-|—|null|undefined|n\/a)$/i.test(String(rawArr).trim()));
            const stBal = String(r.statusBalikan || '').toUpperCase().trim();
            const stPerj = String(r.statusPerjalanan || '').toUpperCase().trim();
            const stSla = String(r.statusSla || '').toUpperCase().trim();
            return !(hasArr || stBal === 'SUDAH SELESAI' || stPerj === 'COMPLETED' || stSla === 'COMPLETED' || stSla === 'ON TIME' || stSla === 'LATE');
        };

        // 1. Cek duplikat Kode Tugas Balikan
        if (cleanRet) {
            const dupByKode = allReturns.find(r => {
                if (!r) return false;
                const rk = String(r.kodeTugasBalikan || r.kodeBalikan || r.kodeTugas || '').trim().toUpperCase();
                return rk && rk === cleanRet;
            });
            if (dupByKode) {
                return {
                    isDuplicate: true,
                    type: 'KODE_BALIKAN',
                    existing: dupByKode,
                    reason: `Kode Tugas Balikan "${kodeBalikan}" sudah pernah diinput sebelumnya (${dupByKode.platNomor || '-'}). Tidak dapat input ganda.`
                };
            }
        }

        // 2. Cek duplikat Kode Tugas Asal (1 keberangkatan hanya boleh punya 1 balikan)
        if (cleanAsal && cleanAsal !== '-') {
            const dupByAsal = allReturns.find(r => {
                if (!r) return false;
                const ra = String(r.kodeTugasAsal || r.kodeAsal || r.id || '').trim().toUpperCase();
                return ra && ra === cleanAsal;
            });
            if (dupByAsal) {
                const existingCode = dupByAsal.kodeTugasBalikan || dupByAsal.kodeTugas || cleanAsal;
                return {
                    isDuplicate: true,
                    type: 'KODE_ASAL',
                    existing: dupByAsal,
                    reason: `Keberangkatan asal "${kodeAsal}" sudah memiliki data balikan (${existingCode}). Tidak dapat diinput 2 kali.`
                };
            }
        }

        // 3. Cek Plat Nomor yang masih memiliki perjalanan balikan AKTIF (ON PROGRESS / belum sampai JKT999)
        if (cleanPlat && cleanPlat !== '-') {
            const activeByPlat = allReturns.find(r => {
                if (!r || !isReturnActive(r)) return false;
                const rp = String(r.platNomor || '').replace(/\s+/g, '').toUpperCase();
                return rp && rp === cleanPlat;
            });
            if (activeByPlat) {
                const existingCode = activeByPlat.kodeTugasBalikan || activeByPlat.kodeTugas || '-';
                return {
                    isDuplicate: true,
                    type: 'PLAT_ACTIVE',
                    existing: activeByPlat,
                    reason: `Armada "${platNomor}" masih memiliki perjalanan balikan aktif (${existingCode} — belum sampai JKT999). Selesaikan balikan tersebut terlebih dahulu.`
                };
            }
        }

        // 4. Cek apakah keberangkatan asal ditandai KOSONGAN (Tidak Ada Balikan)
        if (cleanAsal && cleanAsal !== '-') {
            const allOut = this.getLocalStore('sla_outbound') || [];
            const allInc = this.getLocalStore('incoming') || [];
            const outMatch = allOut.find(o => o && String(o.kodeTugas || o.id || '').trim().toUpperCase() === cleanAsal);
            const incMatch = allInc.find(o => o && String(o.kodeTugas || o.id || '').trim().toUpperCase() === cleanAsal);
            const isMarkedKosongan = Boolean(
                (outMatch && (outMatch.noReturn || String(outMatch.returnStatus || '').toUpperCase() === 'KOSONGAN')) ||
                (incMatch && (incMatch.noReturn || String(incMatch.returnStatus || '').toUpperCase() === 'KOSONGAN'))
            );
            if (isMarkedKosongan) {
                return {
                    isDuplicate: true,
                    type: 'KOSONGAN',
                    existing: outMatch || incMatch,
                    reason: `Armada asal "${kodeAsal}" ditandai KOSONGAN (Tidak Ada Balikan). Batalkan status Kosongan di tab Armada Berangkat terlebih dahulu jika ingin input balikan.`
                };
            }
        }

        return { isDuplicate: false, type: '', reason: '', existing: null };
    },

    /**
     * Tandai atau batalkan status KOSONGAN (Tidak Ada Balikan) pada Armada Berangkat.
     */
    async markOutboundReturnStatus(kodeTugas, isKosongan = true, note = '') {
        const cleanKode = String(kodeTugas || '').trim();
        if (!cleanKode) throw new Error('Kode Tugas tidak valid.');

        if (isKosongan) {
            const allReturns = this.getLocalStore('sla_return') || [];
            const hasRet = allReturns.find(r => r && String(r.kodeTugasAsal || r.kodeAsal || r.id || '').trim().toUpperCase() === cleanKode.toUpperCase());
            if (hasRet) {
                throw new Error(`⛔ Armada ${cleanKode} sudah memiliki data Balikan (${hasRet.kodeTugasBalikan || hasRet.kodeTugas}). Tidak bisa ditandai Kosongan.`);
            }
        }

        const operatorName = (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_active_username') : '') || 'Operator';
        const nowIso = new Date().toISOString();
        const patch = {
            returnStatus: isKosongan ? 'KOSONGAN' : '',
            noReturn: Boolean(isKosongan),
            returnStatusNote: isKosongan ? (note || 'Kosongan (Tidak Ada Balikan)') : '',
            returnStatusUpdatedBy: operatorName,
            returnStatusUpdatedAt: nowIso
        };

        await this.saveDoc('sla_outbound', cleanKode, patch, true);
        try { await this.saveDoc('incoming', cleanKode, patch, true); } catch (_) { }
        await this.recalculateSLARoundtrip(cleanKode);

        await this.logAuditEvent({
            waktu: this.formatStandardDateTime(),
            operator: operatorName,
            shiftId: this.getActiveShiftId(),
            modul: 'SLA Vendor',
            kodeTugas: cleanKode,
            aktivitas: isKosongan
                ? `Menandai armada ${cleanKode} sebagai KOSONGAN (Tidak Ada Balikan)`
                : `Membatalkan status KOSONGAN armada ${cleanKode} (Siap Input Balikan)`
        }).catch(() => { });

        window.dispatchEvent(new CustomEvent('jnt_data_updated', {
            detail: { collection: 'sla_outbound', id: cleanKode }
        }));
        return patch;
    },

    async saveSLAReturn(kodeTugas, returnObj) {
        const shiftId = this.getActiveShiftId();
        const isNewReturn = Boolean(returnObj && returnObj._isNewReturn);

        const kodeBalikan = returnObj.kodeTugasBalikan || returnObj.kodeBalikan || returnObj.kodeTugas || `${kodeTugas}-RET`;
        const kodeAsal = returnObj.kodeTugasAsal || kodeTugas;

        // Guard Anti-Double-Input untuk pencatatan Balikan BARU
        if (isNewReturn) {
            const dupCheck = this.checkDuplicateReturnTrip({
                kodeBalikan,
                kodeAsal,
                platNomor: returnObj.platNomor || ''
            });
            if (dupCheck.isDuplicate) {
                throw new Error(`⛔ ${dupCheck.reason}`);
            }
        }

        // 1. Ambil data SSOT trip asal untuk enrich metadata lengkap
        let incData = {};
        let outData = {};
        let existingRet = {};
        try { incData = (await this.getDoc('incoming', kodeAsal)) || {}; } catch (e) { }
        try { outData = (await this.getDoc('sla_outbound', kodeAsal)) || {}; } catch (e) { }
        try { existingRet = (await this.getDoc('sla_return', kodeAsal)) || {}; } catch (e) { }

        // Guard tambahan dari Cloud Firestore bila cache lokal belum memuat dokumen balikan yang sama
        if (isNewReturn && existingRet && (existingRet.kodeTugasBalikan || existingRet.kodeTugas)) {
            throw new Error(`⛔ Data balikan untuk kode "${kodeAsal}" sudah tercatat di server (${existingRet.kodeTugasBalikan || existingRet.kodeTugas}). Tidak dapat input ganda.`);
        }

        const origin = { ...outData, ...incData };

        const cleanPayloadInput = { ...returnObj };
        delete cleanPayloadInput._isNewReturn;
        const originTrip = origin.trip || origin.namaRute || '';
        const tripName = this.normalizeKontainerToFuso(cleanPayloadInput.trip || (originTrip ? `BALIKAN ${originTrip}` : 'BALIKAN GATEWAY - JKT999'));
        const tripUpper = String(tripName).toUpperCase();
        const inferredFleet = tripUpper.includes('CDD') ? 'CDD' : (tripUpper.includes('WINGBOX') ? 'WINGBOX' : 'FUSO');
        const vendor = cleanPayloadInput.vendor || origin.vendor || (this.resolveTripVendor ? this.resolveTripVendor(origin) : '') || 'J&T';
        const platNomor = cleanPayloadInput.platNomor || origin.platNomor || '-';
        const driver1 = cleanPayloadInput.driver1 || origin.driver1 || '-';
        const driverPhone = cleanPayloadInput.driverPhone || origin.driverPhone || '';
        const driver2 = cleanPayloadInput.driver2 || origin.driver2 || '';
        const driver2Phone = cleanPayloadInput.driver2Phone || origin.driver2Phone || '';
        const totalAwb = cleanPayloadInput.totalAwb !== undefined ? cleanPayloadInput.totalAwb : (origin.totalAwb || 0);
        const tlc = this.normalizeKontainerToFuso(cleanPayloadInput.tlc || origin.tlc || `JKT999 ${inferredFleet}`);
        const jenisMobil = this.normalizeKontainerToFuso(cleanPayloadInput.jenisMobil || origin.jenisMobil || inferredFleet);
        const targetHours = this.resolveEffectiveReturnSLAHours
            ? this.resolveEffectiveReturnSLAHours({ ...origin, ...cleanPayloadInput, trip: tripName, tlc })
            : (cleanPayloadInput.targetSLABalikanHours || cleanPayloadInput.targetSLAHours || origin.targetSLAReturnHours || 16);
        const jamBerangkat = cleanPayloadInput.jamBerangkatGateway || cleanPayloadInput.jamBerangkat || '';
        const jamSampai = cleanPayloadInput.jamSampaiJKT999 || cleanPayloadInput.jamSampaiAktual || '';
        const isFinished = Boolean(jamSampai && jamSampai !== '-');
        const arrivalLoc = cleanPayloadInput.lokasiSampai || 'IN JKT999';
        const resolvedRetPhoto = cleanPayloadInput.fotoSampai || existingRet.fotoSampai || '';

        const enrichedReturn = {
            ...cleanPayloadInput,
            id: kodeAsal,
            kodeTugas: kodeBalikan,
            kodeTugasBalikan: kodeBalikan,
            kodeTugasAsal: kodeAsal,
            vendor: vendor,
            platNomor: platNomor,
            driver1: driver1,
            driverPhone: driverPhone,
            driver2: driver2,
            driver2Phone: driver2Phone,
            totalAwb: totalAwb,
            trip: tripName,
            namaRute: tripName,
            tlc: tlc,
            jenisMobil: jenisMobil,
            tripType: 'RETURN',
            isBalikan: true,
            jamBerangkat: jamBerangkat,
            jamBerangkatGateway: jamBerangkat,
            jamSampaiAktual: jamSampai,
            jamSampaiJKT999: jamSampai,
            targetSLAHours: targetHours,
            targetSLABalikanHours: targetHours,
            ...(isFinished ? { lockedTargetSLABalikanHours: existingRet.lockedTargetSLABalikanHours || targetHours } : {}),
            fotoSampai: resolvedRetPhoto,
            hasFotoSampai: Boolean(resolvedRetPhoto || returnObj.hasFotoSampai || existingRet.hasFotoSampai),
            statusPerjalanan: isFinished ? 'COMPLETED' : 'ON PROGRESS',
            shiftId: shiftId
        };

        // 1. Simpan ke koleksi sla_return (indexed by kodeAsal)
        await this.saveDoc('sla_return', kodeAsal, enrichedReturn, true);

        // 2. Synchronize ke koleksi monitoring_4h (indexed by kodeBalikan)
        let existingMon = null;
        try { existingMon = await this.getDoc('monitoring_4h', kodeBalikan); } catch (e) { }
        if (!existingMon) {
            existingMon = (this.getLocalStore('monitoring_4h') || []).find(m => (m.kodeTugas || m.id) === kodeBalikan) || null;
        }

        const existingSlots = (existingMon && existingMon.slots) ? { ...existingMon.slots } : {};
        const allSlotKeys = this.getMonitoringSlotKeys();
        allSlotKeys.forEach(k => {
            if (!(k in existingSlots)) existingSlots[k] = null;
        });

        const depSlotIdx = this.getDepartureSlotIndex(jamBerangkat);
        const depSlotKey = (depSlotIdx >= 0 && depSlotIdx < allSlotKeys.length) ? allSlotKeys[depSlotIdx] : allSlotKeys[0];

        if (!existingSlots[depSlotKey]) {
            existingSlots[depSlotKey] = {
                lokasi: "OUT GATEWAY",
                keterangan: "Keberangkatan Balikan",
                jenisUpdate: "Lokasi Normal",
                jamUpdateAktual: jamBerangkat,
                inputBy: returnObj.inputBy || sessionStorage.getItem('jnt_active_username') || "Operator",
                shiftId: shiftId,
                statusUpdate: "SUDAH UPDATE"
            };
        }

        let lastLoc = existingSlots[depSlotKey]?.lokasi || "OUT GATEWAY";
        let lastTime = jamBerangkat;
        let lastSlot = depSlotKey;

        if (isFinished) {
            let arrSlotIdx = -1;
            const parsedArr = this.parseMonitoringDate ? this.parseMonitoringDate(jamSampai) : null;
            if (parsedArr && jamBerangkat) {
                arrSlotIdx = this.getCheckinSlotIndexByTime(jamBerangkat, parsedArr);
            }
            if (arrSlotIdx === null || arrSlotIdx < 0 || arrSlotIdx >= allSlotKeys.length) {
                arrSlotIdx = Math.min(allSlotKeys.length - 1, (depSlotIdx >= 0 ? depSlotIdx + 1 : 1));
            }
            const arrSlotKey = allSlotKeys[arrSlotIdx];
            const finalMonPhoto = resolvedRetPhoto || (existingMon && existingMon.fotoSampai) || '';
            existingSlots[arrSlotKey] = {
                lokasi: arrivalLoc,
                keterangan: returnObj.catatan || returnObj.alasan || "Sampai JKT999",
                jenisUpdate: "Sampai",
                jamUpdateAktual: jamSampai,
                inputBy: returnObj.inputBy || sessionStorage.getItem('jnt_active_username') || "Operator",
                shiftId: shiftId,
                statusUpdate: "SUDAH UPDATE",
                ...(finalMonPhoto ? { foto: finalMonPhoto, fotoUrl: finalMonPhoto } : {})
            };
            lastLoc = arrivalLoc;
            lastTime = jamSampai;
            lastSlot = arrSlotKey;
        }

        const monFotoSampai = resolvedRetPhoto || (existingMon && existingMon.fotoSampai) || '';
        const monPayload = {
            id: kodeBalikan,
            kodeTugas: kodeBalikan,
            kodeTugasBalikan: kodeBalikan,
            kodeTugasAsal: kodeAsal,
            vendor: vendor,
            platNomor: platNomor,
            driver1: driver1,
            driverPhone: driverPhone,
            driver2: driver2,
            driver2Phone: driver2Phone,
            totalAwb: totalAwb,
            trip: tripName,
            namaRute: tripName,
            tlc: tlc,
            jenisMobil: jenisMobil,
            tripType: 'RETURN',
            isBalikan: true,
            jamBerangkat: jamBerangkat,
            jamBerangkatGateway: jamBerangkat,
            jamSampaiAktual: jamSampai,
            jamSampaiJKT999: jamSampai,
            targetSLAHours: targetHours,
            targetSLABalikanHours: targetHours,
            slots: existingSlots,
            lastUpdateSlot: lastSlot,
            lastUpdateLokasi: lastLoc,
            lastUpdateTime: lastTime,
            lokasiSampai: isFinished ? arrivalLoc : '',
            fotoSampai: monFotoSampai,
            hasFotoSampai: Boolean(monFotoSampai || returnObj.hasFotoSampai || (existingMon && existingMon.hasFotoSampai)),
            catatanSampai: returnObj.catatan || (existingMon && existingMon.catatanSampai) || '',
            statusPerjalanan: isFinished ? 'COMPLETED' : 'ON PROGRESS',
            shiftId: shiftId
        };

        await this.saveDoc('monitoring_4h', kodeBalikan, monPayload, true);

        // 3. Hitung ulang SLA Roundtrip
        await this.recalculateSLARoundtrip(kodeAsal);

        // 3B. Backup otomatis ke arsip Hosting cPanel jika perjalanan balikan sudah selesai
        if (isFinished) {
            this.saveTripsBatchToHostingArchive([{
                kodeTugas: kodeAsal,
                sla_return: enrichedReturn,
                monitoring_4h: monPayload
            }], false).catch(() => { });
        }

        // 4. Log Audit Trail
        await this.logAuditEvent({
            waktu: this.formatStandardDateTime(),
            operator: returnObj.inputBy || sessionStorage.getItem('jnt_active_username') || "Operator",
            shiftId: shiftId,
            modul: "SLA Vendor",
            kodeTugas: kodeBalikan,
            aktivitas: `Sinkronisasi Perjalanan Balikan (${kodeBalikan} Asal: ${kodeAsal}) ke Monitoring 4 Jam — Status: ${isFinished ? 'COMPLETED' : 'ON PROGRESS'}`
        });

        // 5. Trigger event cross-tab / real-time listener
        window.dispatchEvent(new CustomEvent('jnt_data_updated', {
            detail: { collection: 'sla_return', id: kodeAsal, data: enrichedReturn }
        }));
        window.dispatchEvent(new CustomEvent('jnt_data_updated', {
            detail: { collection: 'monitoring_4h', id: kodeBalikan, data: monPayload }
        }));
    },

    subscribeSLARoundtrip(callback) {
        return this.createSub('sla_roundtrip', callback);
    },

    async recalculateSLARoundtrip(kodeTugas) {
        console.log(`[SLA UPDATE] RECALCULATING ROUNDTRIP for ${kodeTugas}`);
        try {
            const incData = await this.getDoc('incoming', kodeTugas) || {};
            const outData = await this.getDoc('sla_outbound', kodeTugas) || {};
            const retData = await this.getDoc('sla_return', kodeTugas) || {};

            const targetSLAPP = this.resolveEffectiveRoundtripSLAHours
                ? this.resolveEffectiveRoundtripSLAHours({ ...outData, ...incData })
                : (incData.targetSLARoundtripHours || 32);
            const resolvedVendor = this.resolveTripVendor({
                vendor: outData.vendor || incData.vendor || retData.vendor || '',
                platNomor: outData.platNomor || incData.platNomor || retData.platNomor || ''
            });
            const resolvedPlat = outData.platNomor || incData.platNomor || retData.platNomor || '-';

            const isKosongan = Boolean(
                outData.noReturn || String(outData.returnStatus || '').toUpperCase() === 'KOSONGAN' ||
                incData.noReturn || String(incData.returnStatus || '').toUpperCase() === 'KOSONGAN'
            );

            if (!retData || !retData.jamSampaiJKT999) {
                await this.saveDoc('sla_roundtrip', kodeTugas, {
                    kodeTugas: kodeTugas,
                    trip: incData.trip || outData.trip || "-",
                    vendor: resolvedVendor,
                    platNomor: resolvedPlat,
                    wilayah: incData.wilayah || "JAWA",
                    targetSLAPP: targetSLAPP,
                    durasiBerangkatMinutes: outData.durasiBerangkatMinutes || 0,
                    durasiBalikanMinutes: 0,
                    totalDurasiPPMinutes: outData.durasiBerangkatMinutes || 0,
                    totalLatePPMinutes: 0,
                    statusRoundtrip: isKosongan ? "NO_RETURN" : "WAITING_RETURN",
                    keterangan: isKosongan
                        ? "⚪ Kosongan (Tidak Ada Balikan)"
                        : "⏳ Menunggu data perjalanan balikan dari Gateway"
                }, true);
                console.log(`[SLA UPDATE] RECALCULATE ROUNDTRIP ${isKosongan ? 'NO_RETURN' : 'WAITING'} for ${kodeTugas}`);
                return;
            }

            const durasiBerangkatMin = outData.durasiBerangkatMinutes || 0;
            const durasiBalikanMin = retData.durasiBalikanMinutes || 0;
            const totalPPMinutes = durasiBerangkatMin + durasiBalikanMin;

            const targetSLAPPMinutes = targetSLAPP * 60;
            const totalLatePPMinutes = Math.max(0, totalPPMinutes - targetSLAPPMinutes);

            const statusRoundtrip = totalLatePPMinutes > 0 ? "LATE PP" : "ON TIME";
            const keteranganPP = totalLatePPMinutes > 0 ?
                `Terlambat ${Math.floor(totalLatePPMinutes / 60)} jam ${totalLatePPMinutes % 60} menit` :
                "Tiba Tepat Waktu PP";

            await this.saveDoc('sla_roundtrip', kodeTugas, {
                kodeTugas: kodeTugas,
                trip: incData.trip || outData.trip || "-",
                vendor: resolvedVendor,
                platNomor: resolvedPlat,
                wilayah: incData.wilayah || "JAWA",
                targetSLAPP: targetSLAPP,
                durasiBerangkatMinutes: durasiBerangkatMin,
                durasiBalikanMinutes: durasiBalikanMin,
                totalDurasiPPMinutes: totalPPMinutes,
                totalLatePPMinutes: totalLatePPMinutes,
                statusRoundtrip: statusRoundtrip,
                keterangan: keteranganPP
            }, true);

            console.log(`[SLA UPDATE] RECALCULATE ROUNDTRIP SUCCESS for ${kodeTugas}`);
        } catch (err) {
            console.error("Error recalculating SLA Roundtrip:", err);
        }
    },

    // ----------------------------------------------------
    // 5. MONITORING 4 JAM (DATE-AWARE, AUDIT LOGS, & SHIFT TRACKING)
    // ----------------------------------------------------
    determineActiveSlot(dateObj = new Date()) {
        const hour = dateObj.getHours();
        if (hour >= 0 && hour < 4) return "00:00";
        if (hour >= 4 && hour < 8) return "04:00";
        if (hour >= 8 && hour < 12) return "08:00";
        if (hour >= 12 && hour < 16) return "12:00";
        if (hour >= 16 && hour < 20) return "16:00";
        return "20:00";
    },

    getSlotTimeWindowLabel(slotKey) {
        const windows = {
            "00:00": "00:00 - 03:59 WIB",
            "04:00": "04:00 - 07:59 WIB",
            "08:00": "08:00 - 11:59 WIB",
            "12:00": "12:00 - 15:59 WIB",
            "16:00": "16:00 - 19:59 WIB",
            "20:00": "20:00 - 23:59 WIB"
        };
        return windows[slotKey] || "08:00 - 11:59 WIB";
    },

    subscribeActiveIncomingForMonitoring(callback) {
        const DEMO_TRIP_IDS = new Set([
            'DBGX2610020001', 'DBGX2610020002', 'DBGX2610020003',
            'DBGX2610020004', 'DBGX2610020005', 'DBGX2610020006',
            '4234234', 'DBDBDBDB'
        ]);

        let slaCache = this.getLocalStore('sla_outbound') || [];
        let incCache = this.getLocalStore('incoming') || [];
        let monCache = this.getLocalStore('monitoring_4h') || [];
        let retCache = this.getLocalStore('sla_return') || [];

        const buildAndEmit = () => {
            const mergedMap = new Map();

            const upsertTrip = (raw, source) => {
                if (!raw) return;
                const kode = String(raw.kodeTugas || raw.kodeTugasBalikan || raw.id || '').trim();
                if (!kode || DEMO_TRIP_IDS.has(kode)) return;

                const prev = mergedMap.get(kode) || {};
                const merged = { ...prev, ...raw, kodeTugas: kode };

                merged.platNomor = String(raw.platNomor || prev.platNomor || '-').trim();
                merged.trip = String(raw.trip || prev.trip || raw.namaRute || prev.namaRute || raw.tlc || prev.tlc || '-').trim();
                merged.namaRute = String(raw.namaRute || prev.namaRute || raw.rute || prev.rute || merged.trip || '-').trim();
                merged.tlc = String(raw.tlc || prev.tlc || merged.trip || '-').trim();
                merged.vendor = this.resolveTripVendor(merged);

                const rawDriver1 = String(raw.driver1 || raw.driver || prev.driver1 || prev.driver || '-').trim();
                const rawPhone1 = String(raw.driverPhone || raw.driverPhone1 || prev.driverPhone || prev.driverPhone1 || '').trim();
                const dInfo = this.extractDriverAndPhone ? this.extractDriverAndPhone(rawDriver1, rawPhone1) : { driver1: rawDriver1, driverPhone: rawPhone1 };
                merged.driver1 = dInfo.driver1 || rawDriver1 || '-';
                merged.driverPhone = dInfo.driverPhone || rawPhone1 || '';
                merged.driver2 = String(raw.driver2 || prev.driver2 || dInfo.driver2 || '').trim();
                merged.driver2Phone = String(raw.driver2Phone || prev.driver2Phone || dInfo.driver2Phone || '').trim();

                merged.jamBerangkat = raw.jamBerangkat || prev.jamBerangkat || raw.jamBerangkatGateway || prev.jamBerangkatGateway || '';
                merged.jamSampaiAktual = raw.jamSampaiAktual || prev.jamSampaiAktual || raw.jamSampaiJKT999 || prev.jamSampaiJKT999 || '';
                if (merged.jamSampaiAktual && /^(kosong|belum|nihil|onroad|on\s*road|-|—|null|undefined|n\/a)$/i.test(String(merged.jamSampaiAktual).trim())) {
                    merged.jamSampaiAktual = '';
                }

                const rawSt = String(merged.statusPerjalanan || merged.statusSla || merged.status || '').toUpperCase();
                const isCompleted = Boolean(merged.jamSampaiAktual) || rawSt === 'COMPLETED' || rawSt === 'SUDAH SELESAI' || rawSt === 'ON TIME';
                merged._isActiveOnRoad = !isCompleted;
                merged._source = source;

                mergedMap.set(kode, merged);
            };

            incCache.forEach(item => upsertTrip(item, 'incoming'));
            slaCache.forEach(item => upsertTrip(item, 'sla_outbound'));
            monCache.forEach(item => upsertTrip(item, 'monitoring_4h'));
            retCache.forEach(item => {
                const kodeBalikan = item.kodeTugasBalikan || item.kodeBalikan || item.kodeTugas || (item.id ? `${item.id}-RET` : '');
                if (!kodeBalikan) return;
                upsertTrip({
                    ...item,
                    kodeTugas: kodeBalikan,
                    trip: item.trip || 'BALIKAN (Gateway → JKT999)',
                    isBalikan: true,
                    tripType: 'RETURN'
                }, 'sla_return');
            });

            const list = Array.from(mergedMap.values());
            list.sort((a, b) => {
                if (a._isActiveOnRoad !== b._isActiveOnRoad) return a._isActiveOnRoad ? -1 : 1;
                return String(b.jamBerangkat || '').localeCompare(String(a.jamBerangkat || '')) ||
                    String(a.kodeTugas || '').localeCompare(String(b.kodeTugas || ''));
            });

            callback(list);
        };

        let emitTimer = null;
        const scheduleEmit = (immediate = false) => {
            if (emitTimer) clearTimeout(emitTimer);
            if (immediate) buildAndEmit();
            else emitTimer = setTimeout(buildAndEmit, 40);
        };

        scheduleEmit(true);

        const localHandler = (ev) => {
            const col = ev && ev.detail && (ev.detail.collection || ev.detail.colName);
            if (col && !['incoming', 'sla_outbound', 'monitoring_4h', 'sla_return'].includes(col)) return;
            slaCache = this.getLocalStore('sla_outbound') || [];
            incCache = this.getLocalStore('incoming') || [];
            monCache = this.getLocalStore('monitoring_4h') || [];
            retCache = this.getLocalStore('sla_return') || [];
            scheduleEmit(false);
        };
        window.addEventListener('jnt_data_updated', localHandler);

        // ⚡ KUOTA OPTIMIZATION: Hapus listener duplikat koleksi 'incoming' (semua trip sudah 100% sinkron di sla_outbound & monitoring_4h)
        const unsub1 = this._attachSharedSnapshot('sla_outbound', (docs) => {
            slaCache = docs;
            incCache = this.getLocalStore('incoming') || [];
            scheduleEmit(false);
        });
        const unsub2 = this._attachSharedSnapshot('monitoring_4h', (docs) => {
            monCache = docs;
            scheduleEmit(false);
        });
        const unsub4 = this._attachSharedSnapshot('sla_return', (docs) => {
            retCache = docs;
            scheduleEmit(false);
        });

        return () => {
            window.removeEventListener('jnt_data_updated', localHandler);
            if (typeof unsub1 === 'function') unsub1();
            if (typeof unsub2 === 'function') unsub2();
            if (typeof unsub4 === 'function') unsub4();
        };
    },

    subscribeMonitoring4H(callback) {
        if (!window.db) {
            // Fallback for offline / local storage
            return this.createSub('monitoring_4h', (monList) => {
                const incList = this.getLocalStore('incoming') || [];
                const slaList = this.getLocalStore('sla_outbound') || [];
                const retList = this.getLocalStore('sla_return') || [];
                const mergedMap = new Map();
                slaList.forEach(item => { const k = item.kodeTugas || item.id; if (k) mergedMap.set(k, { ...item, slots: {} }); });
                incList.forEach(item => { const k = item.kodeTugas || item.id; if (k && !mergedMap.has(k)) mergedMap.set(k, { ...item, slots: {} }); });

                // Synchronize SLA Return (Armada Balikan)
                retList.forEach(ret => {
                    const retKey = ret.kodeTugasBalikan || ret.kodeBalikan || ret.kodeTugas || (ret.id ? `${ret.id}-RET` : '');
                    if (!retKey) return;
                    const asalKey = ret.kodeTugasAsal || ret.id;
                    const origin = mergedMap.get(asalKey) || {};
                    const originTrip = origin.trip || origin.namaRute || '';
                    const tripName = ret.trip || (originTrip ? `BALIKAN ${originTrip}` : 'BALIKAN GATEWAY - JKT999');
                    const vendor = ret.vendor || origin.vendor || (this.resolveTripVendor ? this.resolveTripVendor(origin) : '') || 'J&T';
                    const jamBerangkat = ret.jamBerangkatGateway || ret.jamBerangkat || '';
                    const jamSampai = ret.jamSampaiJKT999 || ret.jamSampaiAktual || '';
                    const isFinished = Boolean(jamSampai && jamSampai !== '-');

                    mergedMap.set(retKey, JNTFirebaseService._buildReturnMonitoringDoc({
                        ret,
                        origin,
                        retKey,
                        asalKey,
                        vendor,
                        tripName,
                        jamBerangkat,
                        jamSampai,
                        isFinished
                    }));
                });

                (monList || []).forEach(item => {
                    const k = item.kodeTugas || item.id;
                    if (k) {
                        const existing = mergedMap.get(k) || { ...item, slots: {} };
                        mergedMap.set(k, {
                            ...existing,
                            ...item,
                            tripType: item.tripType || existing.tripType || (item.isBalikan || existing.isBalikan ? 'RETURN' : 'OUTBOUND'),
                            isBalikan: Boolean(item.isBalikan || existing.isBalikan),
                            slots: { ...(existing.slots || {}), ...(item.slots || {}) }
                        });
                    }
                });
                callback(Array.from(mergedMap.values()).map(item => {
                    item.vendor = this.resolveTripVendor(item);
                    return this.normalizeMonitoringSlots(item);
                }));
            });
        }

        // REAL-TIME FIRESTORE MULTI-COLLECTION MERGE LISTENER (sla_outbound + incoming + sla_return + monitoring_4h)
        let slaCache = this.getLocalStore('sla_outbound') || [];
        let incCache = this.getLocalStore('incoming') || [];
        let retCache = this.getLocalStore('sla_return') || [];
        let monCache = this.getLocalStore('monitoring_4h') || [];

        const DEMO_TRIP_IDS = new Set([
            'DBGX2610020001', 'DBGX2610020002', 'DBGX2610020003',
            'DBGX2610020004', 'DBGX2610020005', 'DBGX2610020006',
            '4234234', 'DBDBDBDB'
        ]);

        const emitMergedData = () => {
            const mergedMap = new Map();
            const deletedSet = this._getDeletedTripIdsSet();

            // 1. All SLA Outbound trips from Firestore / local cache
            slaCache.forEach(item => {
                const key = String(item.kodeTugas || item.id || '').trim();
                if (key && !DEMO_TRIP_IDS.has(key) && !deletedSet.has(key)) mergedMap.set(key, { ...item, slots: {} });
            });

            // 2. All Incoming trips from Firestore / local cache
            incCache.forEach(item => {
                const key = String(item.kodeTugas || item.id || '').trim();
                if (key && !DEMO_TRIP_IDS.has(key) && !deletedSet.has(key) && !mergedMap.has(key)) mergedMap.set(key, { ...item, slots: {} });
            });

            // 3. Synchronize All SLA Return (Armada Balikan)
            retCache.forEach(ret => {
                const retKey = String(ret.kodeTugasBalikan || ret.kodeBalikan || ret.kodeTugas || (ret.id ? `${ret.id}-RET` : '')).trim();
                if (!retKey || deletedSet.has(retKey)) return;
                const asalKey = String(ret.kodeTugasAsal || ret.id || '').trim();
                if (asalKey && deletedSet.has(asalKey)) return;
                const origin = mergedMap.get(asalKey) || {};
                const originTrip = origin.trip || origin.namaRute || '';
                const tripName = ret.trip || (originTrip ? `BALIKAN ${originTrip}` : 'BALIKAN GATEWAY - JKT999');
                const vendor = ret.vendor || origin.vendor || this.resolveTripVendor(origin) || 'J&T';
                const jamBerangkat = ret.jamBerangkatGateway || ret.jamBerangkat || '';
                const jamSampai = ret.jamSampaiJKT999 || ret.jamSampaiAktual || '';
                const isFinished = Boolean(jamSampai && jamSampai !== '-');

                const retDoc = JNTFirebaseService._buildReturnMonitoringDoc({
                    ret,
                    origin,
                    retKey,
                    asalKey,
                    vendor,
                    tripName,
                    jamBerangkat,
                    jamSampai,
                    isFinished
                });

                if (!mergedMap.has(retKey)) {
                    mergedMap.set(retKey, retDoc);
                } else {
                    const existing = mergedMap.get(retKey);
                    mergedMap.set(retKey, { ...retDoc, ...existing, tripType: 'RETURN', isBalikan: true });
                }
            });

            // 4. All Monitoring 4H slot check-ins from Firestore / local cache
            monCache.forEach(item => {
                const key = String(item.kodeTugas || item.id || '').trim();
                if (key && !DEMO_TRIP_IDS.has(key) && !deletedSet.has(key)) {
                    const existing = mergedMap.get(key) || {};
                    const mergedSlots = { ...(existing.slots || {}), ...(item.slots || {}) };
                    mergedMap.set(key, {
                        ...existing,
                        ...item, // Prioritas 1: Data snapshot monitoring_4h terbaru menjadi prioritas utama, fallback ke existing bila kosong
                        trip: item.trip || existing.trip || item.namaRute || existing.namaRute || '',
                        namaRute: item.namaRute || existing.namaRute || item.trip || existing.trip || '',
                        tlc: item.tlc || existing.tlc || '',
                        vendor: item.vendor || existing.vendor || '',
                        platNomor: item.platNomor || existing.platNomor || '',
                        driver1: item.driver1 || existing.driver1 || '',
                        driver2: item.driver2 || existing.driver2 || '',
                        jamBerangkat: item.jamBerangkat || existing.jamBerangkat || '',
                        tripType: item.tripType || existing.tripType || (item.isBalikan || existing.isBalikan ? 'RETURN' : 'OUTBOUND'),
                        isBalikan: Boolean(item.isBalikan || existing.isBalikan),
                        kodeTugasBalikan: item.kodeTugasBalikan || existing.kodeTugasBalikan || (item.isBalikan ? key : ''),
                        kodeTugasAsal: item.kodeTugasAsal || existing.kodeTugasAsal || '',
                        jamSampaiAktual: item.jamSampaiAktual || existing.jamSampaiAktual || '',
                        jamSampaiJKT999: item.jamSampaiJKT999 || item.jamSampaiAktual || existing.jamSampaiJKT999 || existing.jamSampaiAktual || '',
                        fotoSampai: item.fotoSampai || existing.fotoSampai || '',
                        hasFotoSampai: Boolean(item.hasFotoSampai || existing.hasFotoSampai || item.fotoSampai || existing.fotoSampai),
                        lokasiSampai: item.lokasiSampai || existing.lokasiSampai || '',
                        catatanSampai: item.catatanSampai || existing.catatanSampai || item.catatan || existing.catatan || '',
                        catatan: item.catatan || existing.catatan || item.catatanSampai || existing.catatanSampai || '',
                        driverPhone: item.driverPhone || existing.driverPhone || '',
                        driver2Phone: item.driver2Phone || existing.driver2Phone || '',
                        totalAwb: item.totalAwb || existing.totalAwb || '',
                        inputBy: item.inputBy || existing.inputBy || '',
                        slots: mergedSlots,
                        lastUpdateSlot: item.lastUpdateSlot || existing.lastUpdateSlot || '',
                        lastUpdateLokasi: item.lastUpdateLokasi || existing.lastUpdateLokasi || '',
                        lastUpdateTime: item.lastUpdateTime || existing.lastUpdateTime || '',
                        statusPerjalanan: item.statusPerjalanan || existing.statusPerjalanan || 'ON PROGRESS'
                    });
                }
            });

            const mergedList = Array.from(mergedMap.values()).map(item => {
                item.vendor = this.resolveTripVendor(item);
                const normItem = this.normalizeMonitoringSlots(item);
                const targetH = this.resolveEffectiveTargetSLAHours(normItem);
                normItem.targetSLAHours = targetH;
                normItem.targetSLAOutboundHours = targetH;
                if (normItem.jamSampaiAktual && normItem.jamBerangkat) {
                    normItem.jamSampaiAktual = this.normalizeArrivalAgainstDeparture(
                        normItem.jamBerangkat,
                        normItem.jamSampaiAktual,
                        targetH,
                        normItem.slots
                    );
                }
                return normItem;
            });
            this.saveLocalStore('monitoring_4h', mergedList);
            callback(this.filterListByActiveVendorScope('monitoring_4h', mergedList));
        };

        let monEmitTimer = null;
        const scheduleEmitMon = (immediate = false) => {
            if (monEmitTimer) clearTimeout(monEmitTimer);
            if (immediate) {
                emitMergedData();
            } else {
                monEmitTimer = setTimeout(emitMergedData, 30);
            }
        };

        // Emit cached data immediately (0ms delay for tabs & KPI cards)
        scheduleEmitMon(true);

        const localHandler = (ev) => {
            const col = ev && ev.detail && (ev.detail.collection || ev.detail.colName);
            if (col && col !== 'sla_outbound' && col !== 'incoming' && col !== 'sla_return' && col !== 'monitoring_4h') return;
            slaCache = this.getLocalStore('sla_outbound') || [];
            incCache = this.getLocalStore('incoming') || [];
            retCache = this.getLocalStore('sla_return') || [];
            monCache = this.getLocalStore('monitoring_4h') || [];
            scheduleEmitMon(false);
        };
        window.addEventListener('jnt_data_updated', localHandler);

        // ⚡ KUOTA OPTIMIZATION: Hapus listener duplikat koleksi 'incoming' (semua trip sudah 100% sinkron di sla_outbound & monitoring_4h)
        const unsubSla = this._attachSharedSnapshot('sla_outbound', (docs) => {
            slaCache = docs;
            incCache = this.getLocalStore('incoming') || [];
            scheduleEmitMon(false);
        });
        const unsubRet = this._attachSharedSnapshot('sla_return', (docs) => {
            retCache = docs;
            scheduleEmitMon(false);
        });
        const unsubMon = this._attachSharedSnapshot('monitoring_4h', (docs) => {
            monCache = docs;
            scheduleEmitMon(false);
        });

        return () => {
            window.removeEventListener('jnt_data_updated', localHandler);
            if (typeof unsubSla === 'function') unsubSla();
            if (typeof unsubRet === 'function') unsubRet();
            if (typeof unsubMon === 'function') unsubMon();
        };
    },

    async saveMonitoringSlotUpdate(kodeTugas, slotKey, lokasi, keterangan = "", jenisUpdate = "Lokasi Normal", jamUpdateAktual = "", inputBy = "", statusPerjalanan = "ON PROGRESS") {
        const activeUserName = sessionStorage.getItem('jnt_active_username') || "Farizs Hakim";
        const actualInputBy = inputBy || activeUserName;
        const shiftId = this.getActiveShiftId();
        let existing = {};
        const localList = this.getLocalStore('monitoring_4h');
        const foundLocal = localList.find(i => (i.id === kodeTugas || i.kodeTugas === kodeTugas));
        if (foundLocal) existing = foundLocal;

        if (window.db) {
            try {
                const docSnap = await window.db.collection('monitoring_4h').doc(kodeTugas).get();
                if (docSnap.exists) existing = { ...existing, ...docSnap.data() };
            } catch (e) {
                console.warn("saveMonitoringSlotUpdate get notice:", e.message);
            }
        }
        if (!existing.slots) existing.slots = {};

        const incList = this.getLocalStore('incoming') || [];
        const incData = incList.find(i => (i.id === kodeTugas || i.kodeTugas === kodeTugas)) || {};

        // Perbaiki data lama: update posisi yang tercatat sebelum OUT JAKARTA dipindah ke slot setelahnya
        existing = this.normalizeMonitoringSlots(existing);
        existing.slots = { ...existing.slots };

        // GUARD: update posisi 4 jam hanya boleh SETELAH OUT JAKARTA
        const keys24 = this.getMonitoringSlotKeys();
        const targetIdx = keys24.indexOf(slotKey);
        if (targetIdx < 0) {
            throw new Error(`Slot ${slotKey} tidak valid.`);
        }
        const minIdx = this.getMinCheckinSlotIndex({
            ...existing,
            jamBerangkat: existing.jamBerangkat || incData.jamBerangkat || ""
        });
        if (targetIdx < minIdx) {
            throw new Error(`Slot ${slotKey} berada sebelum/bersamaan dengan OUT JKT999. Update posisi 4 jam hanya bisa diinput setelah armada OUT JKT999.`);
        }

        const oldSlotData = existing.slots[slotKey];
        const newSlotData = {
            lokasi: lokasi,
            keterangan: keterangan,
            jenisUpdate: jenisUpdate,
            jamUpdateAktual: jamUpdateAktual ? this.formatStandardDateTime(jamUpdateAktual) : this.formatStandardDateTime(),
            inputBy: inputBy,
            shiftId: shiftId,
            statusUpdate: "SUDAH UPDATE"
        };

        // Audit Trail Log if Overwriting an existing slot
        if (oldSlotData && oldSlotData.lokasi && oldSlotData.lokasi !== lokasi) {
            await this.logAuditEvent({
                waktu: newSlotData.jamUpdateAktual,
                operator: inputBy,
                shiftId: shiftId,
                modul: "Monitoring 4H",
                kodeTugas: kodeTugas,
                aktivitas: `Revisi Posisi Slot ${slotKey} (${oldSlotData.lokasi} ➔ ${lokasi})`
            });
        } else {
            await this.logAuditEvent({
                waktu: newSlotData.jamUpdateAktual,
                operator: inputBy,
                shiftId: shiftId,
                modul: "Monitoring 4H",
                kodeTugas: kodeTugas,
                aktivitas: `Check-in Posisi Slot ${slotKey} (${lokasi})`
            });
        }

        existing.slots[slotKey] = newSlotData;

        // ⚡ CONCURRENCY CONTROL (ATOMIC SLOT MERGE):
        // Ambil kembali snapshot dokumen terbaru tepat sebelum menyimpan dan gabungkan HANYA slot yang terisi (non-null)
        // agar dua operator yang meng-update slot berbeda (mis. Slot 08:00 & Slot 12:00) pada saat bersamaan
        // tidak saling menimpa slot operator lain dengan nilai null!
        if (window.db) {
            try {
                const latestSnap = await window.db.collection('monitoring_4h').doc(kodeTugas).get();
                if (latestSnap.exists) {
                    const latestData = latestSnap.data() || {};
                    const latestSlots = latestData.slots || {};
                    const mergedNonNullSlots = { ...existing.slots };
                    Object.keys(latestSlots).forEach(k => {
                        if (k !== slotKey && latestSlots[k] && typeof latestSlots[k] === 'object' && latestSlots[k].lokasi) {
                            mergedNonNullSlots[k] = latestSlots[k];
                        }
                    });
                    mergedNonNullSlots[slotKey] = newSlotData;
                    existing.slots = mergedNonNullSlots;
                }
            } catch (_) { }
        }

        // Bersihkan key bernilai null pada payload slots yang tidak disentuh agar merge Firestore tidak menimpa slot paralel
        const cleanSlotsPayload = {};
        Object.keys(existing.slots || {}).forEach(k => {
            if (existing.slots[k] && typeof existing.slots[k] === 'object') {
                cleanSlotsPayload[k] = existing.slots[k];
            }
        });
        cleanSlotsPayload[slotKey] = newSlotData;

        const updateObj = {
            ...existing,
            kodeTugas: kodeTugas,
            platNomor: existing.platNomor || incData.platNomor || "",
            driver1: existing.driver1 || incData.driver1 || "",
            trip: existing.trip || incData.trip || "",
            namaRute: existing.namaRute || incData.namaRute || "",
            vendor: existing.vendor || incData.vendor || incData.namaVendor || "",
            namaVendor: existing.namaVendor || incData.namaVendor || incData.vendor || "",
            tlc: existing.tlc || incData.tlc || "",
            jamBerangkat: existing.jamBerangkat || incData.jamBerangkat || "",
            slots: cleanSlotsPayload,
            lastUpdateSlot: slotKey,
            lastUpdateLokasi: lokasi,
            lastUpdateTime: newSlotData.jamUpdateAktual,
            lastUpdateBy: actualInputBy,
            statusPerjalanan: statusPerjalanan
        };

        const result = await this.saveDoc('monitoring_4h', kodeTugas, updateObj, true);

        // Deteksi apakah ini Armada Balikan (agar tidak membuat dokumen hantu di incoming/sla_outbound)
        const localRetList = this.getLocalStore('sla_return') || [];
        const matchedRet = localRetList.find(r => (r.kodeTugasBalikan === kodeTugas) || (r.kodeTugas === kodeTugas) || (r.id === kodeTugas));
        const isReturnTrip = Boolean(
            updateObj.isBalikan ||
            updateObj.tripType === 'RETURN' ||
            updateObj.kodeTugasAsal ||
            matchedRet
        );

        // Auto-sync status to Incoming, SLA Outbound, SLA Return & Trouble & Laka
        if (statusPerjalanan === 'COMPLETED' || statusPerjalanan === 'SUDAH SELESAI') {
            if (isReturnTrip) {
                const asalKey = (matchedRet && (matchedRet.id || matchedRet.kodeTugasAsal)) || updateObj.kodeTugasAsal || kodeTugas;
                let retDoc = matchedRet || {};
                try { retDoc = (await this.getDoc('sla_return', asalKey)) || retDoc; } catch (e) { }
                const targetHours = this.resolveEffectiveReturnSLAHours
                    ? this.resolveEffectiveReturnSLAHours({ ...retDoc, ...updateObj, jamSampaiJKT999: '', jamSampaiAktual: '', statusPerjalanan: 'ON PROGRESS', statusBalikan: 'ON PROGRESS' })
                    : (updateObj.targetSLABalikanHours || retDoc.targetSLABalikanHours || 16);
                const depStr = updateObj.jamBerangkatGateway || updateObj.jamBerangkat || retDoc.jamBerangkatGateway;
                const dBerg = this.parseMonitoringDate ? this.parseMonitoringDate(depStr) : null;
                const dSamp = this.parseMonitoringDate ? this.parseMonitoringDate(newSlotData.jamUpdateAktual) : null;
                let durasiMin = 0;
                if (dBerg && dSamp && dSamp > dBerg) durasiMin = Math.round((dSamp - dBerg) / 60000);
                const lateMin = Math.max(0, durasiMin - targetHours * 60);

                await this.saveDoc('sla_return', asalKey, {
                    ...retDoc,
                    jamSampaiJKT999: newSlotData.jamUpdateAktual,
                    jamSampaiAktual: newSlotData.jamUpdateAktual,
                    durasiBalikanMinutes: durasiMin,
                    totalTelatMinutes: lateMin,
                    lockedTargetSLABalikanHours: retDoc.lockedTargetSLABalikanHours || targetHours,
                    statusBalikan: 'SUDAH SELESAI',
                    statusPerjalanan: 'COMPLETED',
                    statusSla: lateMin > 0 ? 'LATE' : 'ON TIME'
                }, true);
                await this.recalculateSLARoundtrip(asalKey);
                window.dispatchEvent(new CustomEvent('jnt_data_updated', {
                    detail: { collection: 'sla_return', id: asalKey }
                }));
            } else {
                const lockedOutH = this.resolveEffectiveTargetSLAHours
                    ? this.resolveEffectiveTargetSLAHours({ ...incData, ...updateObj, jamSampaiAktual: '', statusPerjalanan: 'ON PROGRESS', statusSla: 'ON PROGRESS' })
                    : (incData.targetSLAHours || 16);
                const incUpdated = await this.saveDoc('incoming', kodeTugas, { status: 'SUDAH SELESAI', jamSampaiAktual: newSlotData.jamUpdateAktual, lockedTargetSLAHours: lockedOutH }, true);
                const slaUpdated = await this.saveDoc('sla_outbound', kodeTugas, { jamSampaiAktual: newSlotData.jamUpdateAktual, statusSla: 'ON TIME', lockedTargetSLAHours: lockedOutH }, true);
                // Arsipkan trip yang sudah selesai ke hosting cPanel (trip_archive.php) tanpa menghapus dari Firestore
                this.saveTripsBatchToHostingArchive([{
                    kodeTugas,
                    incoming: incUpdated,
                    sla_outbound: slaUpdated,
                    monitoring_4h: result
                }], false).catch(() => { });
            }
        } else if (jenisUpdate === 'Trouble' || jenisUpdate === 'Laka' || statusPerjalanan === 'KENDALA') {
            const alasanText = (keterangan && String(keterangan).trim())
                ? String(keterangan).trim()
                : `Kendala di ${lokasi || 'jalur rute'}`;

            if (isReturnTrip) {
                const asalKey = (matchedRet && (matchedRet.id || matchedRet.kodeTugasAsal)) || updateObj.kodeTugasAsal || kodeTugas;
                let retDoc = matchedRet || {};
                try { retDoc = (await this.getDoc('sla_return', asalKey)) || retDoc; } catch (e) { }
                await this.saveDoc('sla_return', asalKey, {
                    ...retDoc,
                    statusPerjalanan: 'KENDALA',
                    statusBalikan: 'KENDALA',
                    statusSla: 'KENDALA',
                    alasan: alasanText
                }, true);
            } else {
                await this.saveDoc('incoming', kodeTugas, { status: 'KENDALA', alasan: alasanText }, true);
                await this.saveDoc('sla_outbound', kodeTugas, { statusSla: 'KENDALA', alasan: alasanText }, true);
            }

            // Sinkronisasi 2 arah: Monitoring 4 Jam (KENDALA) -> Trouble & Laka
            try {
                const existingTroubles = this.getLocalStore('troubles') || [];
                const openTrouble = existingTroubles.find(t =>
                    t && t.kodeTugas === kodeTugas &&
                    t.status !== 'SUDAH SELESAI' &&
                    t.status !== 'RESOLVED' &&
                    t.status !== 'SELESAI'
                );
                if (openTrouble) {
                    const noteMsg = `[Monitoring 4H Slot ${slotKey}] Posisi: ${lokasi || '-'}${keterangan ? ' — ' + keterangan : ''}`;
                    await this.updateIncidentStatus(
                        openTrouble.incidentId || openTrouble.id,
                        openTrouble.status || 'DALAM PENANGANAN',
                        noteMsg,
                        actualInputBy,
                        false
                    );
                } else {
                    const lowerKet = `${jenisUpdate} ${keterangan || ''}`.toLowerCase();
                    let autoJenis = 'Kerusakan pada Kendaraan';
                    if (/(laka|kecelakaan|tabrak|terguling|bentur)/i.test(lowerKet)) {
                        autoJenis = 'Kecelakaan / Laka Lantas';
                    } else if (/(macet|banjir|longsor|cuaca|hujan|tutup jalan)/i.test(lowerKet)) {
                        autoJenis = 'Kemacetan / Cuaca Ekstrem';
                    } else if (/(dokumen|sj|surat jalan|admin|segel)/i.test(lowerKet)) {
                        autoJenis = 'Kendala Operasional Mitra Jastip';
                    }
                    await this.addTroubleIncident({
                        kodeTugas: kodeTugas,
                        platNomor: updateObj.platNomor || (matchedRet && matchedRet.platNomor) || '',
                        vendor: updateObj.vendor || (matchedRet && matchedRet.vendor) || '',
                        driver: updateObj.driver1 || (matchedRet && matchedRet.driver1) || '',
                        driverPhone: updateObj.driverPhone || (matchedRet && matchedRet.driverPhone) || '',
                        tlc: updateObj.tlc || (matchedRet && matchedRet.tlc) || '',
                        rute: updateObj.namaRute || updateObj.trip || (matchedRet && (matchedRet.namaRute || matchedRet.trip)) || '',
                        jenis: autoJenis,
                        kategoriTrouble: autoJenis,
                        lokasiKejadian: lokasi || 'Jalur Rute',
                        waktuKejadian: newSlotData.jamUpdateAktual,
                        deskripsi: `[Auto-Sync Monitoring 4H Slot ${slotKey}] ${keterangan || 'Kendala dilaporkan pada check-in 4 jam di ' + (lokasi || 'jalur rute')}`,
                        dilaporkanOleh: actualInputBy,
                        status: 'DALAM PENANGANAN',
                        isBalikan: isReturnTrip,
                        _skipTripStatusSync: true
                    });
                }
            } catch (trSyncErr) {
                console.warn('[MONITORING->TROUBLE SYNC] Notice:', trSyncErr && trSyncErr.message ? trSyncErr.message : trSyncErr);
            }
        }
        return result;
    },
    /**
     * Upload Foto ke Hosting cPanel via upload.php
     * Menyimpan fisik gambar ke folder /uploads/ di hosting cPanel,
     * dan mengembalikan URL publik gambar untuk disimpan ke Firestore.
     * @param {File|Blob|string} photoData - Objek File/Blob atau string Base64 dataURL
     * @param {string} prefix - Prefix nama file (misal 'sampai', 'trouble')
     * @returns {Promise<string>} - Mengembalikan URL foto di hosting, atau fallback ke dataURL jika upload gagal
     */
    async compressImageToCloudPayload(photoData, maxWidth = 960, quality = 0.72) {
        if (!photoData) return { blob: null, dataUrl: null };
        if (typeof photoData === 'string' && !photoData.startsWith('data:image')) {
            return { blob: null, dataUrl: photoData };
        }

        const readAsDataUrl = (input) => new Promise((resolve, reject) => {
            if (typeof input === 'string') return resolve(input);
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(input);
        });

        try {
            const rawDataUrl = await readAsDataUrl(photoData);
            if (typeof document === 'undefined' || typeof Image === 'undefined') {
                return { blob: photoData instanceof Blob ? photoData : null, dataUrl: rawDataUrl };
            }

            return await new Promise((resolve) => {
                const img = new Image();
                img.onload = () => {
                    try {
                        let w = img.naturalWidth || img.width || maxWidth;
                        let h = img.naturalHeight || img.height || maxWidth;
                        if (w > maxWidth || h > maxWidth) {
                            const scale = maxWidth / Math.max(w, h);
                            w = Math.max(1, Math.round(w * scale));
                            h = Math.max(1, Math.round(h * scale));
                        }
                        const canvas = document.createElement('canvas');
                        canvas.width = w;
                        canvas.height = h;
                        const ctx = canvas.getContext('2d');
                        ctx.drawImage(img, 0, 0, w, h);

                        let q = quality;
                        let dataUrl = canvas.toDataURL('image/jpeg', q);
                        // Pastikan ukuran aman di bawah batas 1MB dokumen Cloud Firestore
                        if (dataUrl.length > 420000) {
                            q = 0.55;
                            dataUrl = canvas.toDataURL('image/jpeg', q);
                        }
                        if (canvas.toBlob) {
                            canvas.toBlob((blob) => {
                                resolve({
                                    blob: blob || (photoData instanceof Blob ? photoData : null),
                                    dataUrl
                                });
                            }, 'image/jpeg', q);
                        } else {
                            resolve({ blob: photoData instanceof Blob ? photoData : null, dataUrl });
                        }
                    } catch (_) {
                        resolve({ blob: photoData instanceof Blob ? photoData : null, dataUrl: rawDataUrl });
                    }
                };
                img.onerror = () => resolve({ blob: photoData instanceof Blob ? photoData : null, dataUrl: rawDataUrl });
                img.src = rawDataUrl;
            });
        } catch (err) {
            return { blob: photoData instanceof Blob ? photoData : null, dataUrl: typeof photoData === 'string' ? photoData : null };
        }
    },

    async uploadPhotoToHosting(photoData, prefix = 'bukti') {
        if (!photoData) return null;
        if (typeof photoData === 'string' && (photoData.startsWith('http://') || photoData.startsWith('https://') || photoData.startsWith('uploads/'))) {
            return photoData;
        }

        const { blob, dataUrl } = await this.compressImageToCloudPayload(photoData, 960, 0.72);
        const fileToSend = blob || (photoData instanceof Blob ? photoData : null);

        // Tier 1: Upload ke cPanel / PHP Hosting (upload.php) bila tersedia
        try {
            if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
                const uploadEndpoint = 'upload.php';
                const authHeaders = {};
                if (window.auth && window.auth.currentUser && !window.auth.currentUser.isAnonymous) {
                    try {
                        const tok = await window.auth.currentUser.getIdToken();
                        if (tok) authHeaders['Authorization'] = `Bearer ${tok}`;
                    } catch (_) { }
                }
                let response = null;

                if (fileToSend) {
                    const formData = new FormData();
                    const origName = (photoData && photoData.name) ? photoData.name.replace(/\.[^/.]+$/, '') : `${prefix}_${Date.now()}`;
                    formData.append('file', fileToSend, `${origName}.jpg`);
                    formData.append('prefix', prefix);
                    response = await fetch(uploadEndpoint, { method: 'POST', headers: authHeaders, body: formData });
                } else if (dataUrl && dataUrl.startsWith('data:image')) {
                    response = await fetch(uploadEndpoint, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', ...authHeaders },
                        body: JSON.stringify({ image: dataUrl, prefix: prefix })
                    });
                }

                const contentType = response && response.headers ? (response.headers.get('content-type') || '') : '';
                if (response && response.ok && contentType.includes('application/json')) {
                    const result = await response.json();
                    if (result && result.success && result.url) {
                        console.log('✅ [HOSTING UPLOAD] Foto tersimpan di server:', result.url);
                        return result.url;
                    }
                }
            }
        } catch (err) {
            console.warn('⚠️ [HOSTING UPLOAD] upload.php tidak tersedia, mencoba Firebase Storage:', err.message);
        }

        // Tier 2: Upload ke Firebase Storage (jika SDK & Storage Bucket aktif) dengan timeout 4 detik
        try {
            if (typeof window !== 'undefined' && window.storage) {
                const safePrefix = String(prefix || 'bukti').replace(/[^a-zA-Z0-9_-]/g, '_');
                const fileName = `bukti_sampai/${safePrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.jpg`;
                const ref = window.storage.ref(fileName);
                const uploadTask = fileToSend
                    ? ref.put(fileToSend, { contentType: 'image/jpeg' })
                    : (dataUrl && dataUrl.startsWith('data:image') ? ref.putString(dataUrl, 'data_url') : null);

                if (uploadTask) {
                    const url = await Promise.race([
                        new Promise((resolve, reject) => {
                            uploadTask.on(
                                'state_changed',
                                null,
                                (error) => reject(error),
                                async () => {
                                    try {
                                        resolve(await ref.getDownloadURL());
                                    } catch (e) {
                                        reject(e);
                                    }
                                }
                            );
                        }),
                        new Promise((_, reject) => setTimeout(() => {
                            try { if (typeof uploadTask.cancel === 'function') uploadTask.cancel(); } catch (_) { }
                            reject(new Error('Firebase Storage upload timeout'));
                        }, 4000))
                    ]);
                    if (url) {
                        console.log('✅ [FIREBASE STORAGE] Foto tersimpan di Cloud Storage:', url);
                        return url;
                    }
                }
            }
        } catch (err) {
            console.warn('⚠️ [FIREBASE STORAGE] Fallback ke payload terkompresi Cloud Firestore:', err.message);
        }

        // Tier 3: Kembalikan Data URL terkompresi agar tersimpan ke Cloud Firestore (tidak pernah ke localStorage)
        return dataUrl || (typeof photoData === 'string' ? photoData : null);
    },

    // ----------------------------------------------------
    // 6. INCIDENT MANAGEMENT (TROUBLE & LAKA)
    // ----------------------------------------------------
    subscribeTroubles(callback) {
        return this.createSub('troubles', callback);
    },

    async _restoreTripAfterTrouble(kodeTugas) {
        if (!kodeTugas || kodeTugas === '-') return;
        const retList = this.getLocalStore('sla_return') || [];
        const monList = this.getLocalStore('monitoring_4h') || [];
        const retMatch = retList.find(r => (r.kodeTugasBalikan === kodeTugas) || (r.kodeTugas === kodeTugas) || (r.id === kodeTugas));
        const monMatch = monList.find(m => (m.kodeTugas === kodeTugas) || (m.id === kodeTugas));
        const isReturn = Boolean(
            retMatch ||
            (monMatch && (monMatch.tripType === 'RETURN' || monMatch.isBalikan)) ||
            String(kodeTugas).toUpperCase().includes('-RET')
        );

        if (isReturn) {
            const retKey = (retMatch && (retMatch.id || retMatch.kodeTugasAsal)) || (monMatch && monMatch.kodeTugasAsal) || kodeTugas;
            let retDoc = retMatch || null;
            if (!retDoc) {
                try { retDoc = await this.getDoc('sla_return', retKey); } catch (_) { }
            }
            if (!retDoc || retDoc._pendingDelete) return;
            const rawArr = retDoc.jamSampaiJKT999 || retDoc.jamSampaiAktual || '';
            const isCompletedRet = Boolean(rawArr && rawArr !== '-') || retDoc.statusPerjalanan === 'COMPLETED' || retDoc.statusBalikan === 'SUDAH SELESAI';
            if (!isCompletedRet) {
                await this.saveDoc('monitoring_4h', kodeTugas, { statusPerjalanan: 'ON PROGRESS' }, true);
                await this.saveDoc('sla_return', retKey, { statusPerjalanan: 'ON PROGRESS', statusBalikan: 'ON PROGRESS', statusSla: 'BERJALAN' }, true);
            } else {
                const lateMin = Number(retDoc.totalTelatMinutes) || 0;
                await this.saveDoc('monitoring_4h', kodeTugas, { statusPerjalanan: 'COMPLETED' }, true);
                await this.saveDoc('sla_return', retKey, { statusPerjalanan: 'COMPLETED', statusBalikan: 'SUDAH SELESAI', statusSla: lateMin > 0 ? 'LATE' : 'ON TIME' }, true);
            }
            return;
        }

        const incDoc = await this.getDoc('incoming', kodeTugas);
        if (incDoc && !incDoc._pendingDelete) {
            const slaDoc = await this.getDoc('sla_outbound', kodeTugas);
            const rawArr = incDoc.jamSampaiAktual || (slaDoc && slaDoc.jamSampaiAktual) || '';
            const isCompletedTrip = incDoc.status === 'SUDAH SELESAI' || incDoc.status === 'COMPLETED' || Boolean(rawArr && rawArr !== '-');

            if (!isCompletedTrip) {
                await this.saveDoc('monitoring_4h', kodeTugas, { statusPerjalanan: 'ON PROGRESS' }, true);
                await this.saveDoc('incoming', kodeTugas, { status: 'SEDANG DIPROSES' }, true);
                await this.saveDoc('sla_outbound', kodeTugas, { statusSla: 'BERJALAN' }, true);
            } else {
                await this.saveDoc('monitoring_4h', kodeTugas, { statusPerjalanan: 'COMPLETED' }, true);
                await this.saveDoc('incoming', kodeTugas, { status: 'SUDAH SELESAI' }, true);
                await this.saveDoc('sla_outbound', kodeTugas, { statusSla: slaDoc && Number(slaDoc.lateMinutes) > 0 ? 'LATE' : 'ON TIME' }, true);
            }
        }
    },

    async addTroubleIncident(incidentData) {
        const shiftId = this.getActiveShiftId();

        // Prevent duplicate open incident for the same vehicle/kodeTugas
        if (incidentData.kodeTugas && incidentData.kodeTugas !== "-") {
            const existingIncidents = this.getLocalStore('troubles') || [];
            const hasOpen = existingIncidents.some(i =>
                i.kodeTugas === incidentData.kodeTugas &&
                i.status !== 'SUDAH SELESAI' &&
                i.status !== 'RESOLVED' &&
                i.status !== 'SELESAI'
            );
            if (hasOpen) {
                throw new Error(`⚠️ Kendala/Incident untuk Kode Tugas "${incidentData.kodeTugas}" masih berstatus aktif! Harap selesaikan atau perbarui kejadian yang sudah ada.`);
            }
        }

        // Auto-fill master details if available from Incoming / SLA Outbound / SLA Return / Monitoring 4H SSOT
        let incMaster = {};
        if (incidentData.kodeTugas) {
            const k = incidentData.kodeTugas;
            const localInc = (this.getLocalStore('incoming') || []).find(i => (i.kodeTugas || i.id) === k);
            const localSla = (this.getLocalStore('sla_outbound') || []).find(i => (i.kodeTugas || i.id) === k);
            const localRet = (this.getLocalStore('sla_return') || []).find(r => (r.kodeTugasBalikan === k) || (r.kodeTugas === k) || (r.id === k));
            const localMon = (this.getLocalStore('monitoring_4h') || []).find(i => (i.kodeTugas || i.id) === k);
            incMaster = { ...(localInc || {}), ...(localSla || {}), ...(localRet || {}), ...(localMon || {}) };
            if (!incMaster.kodeTugas && !incMaster.kodeTugasBalikan && window.db) {
                try {
                    incMaster = (await this.getDoc('sla_outbound', k)) || (await this.getDoc('incoming', k)) || (await this.getDoc('monitoring_4h', k)) || (await this.getDoc('sla_return', k)) || {};
                } catch (_) { }
            }
        }

        const resolvedVendor = this.resolveTripVendor({
            vendor: incidentData.vendor || incMaster.vendor || incMaster.namaVendor || '',
            platNomor: incidentData.platNomor || incMaster.platNomor || ''
        });
        const resolvedTlc = incidentData.tlc || incMaster.tlc || incMaster.trip || incidentData.rute || "-";
        const resolvedRute = incidentData.rute || incMaster.namaRute || incMaster.rute || incMaster.trip || "-";
        const isBalikanTrip = Boolean(incidentData.isBalikan || incMaster.isBalikan || incMaster.tripType === 'RETURN' || incMaster.kodeTugasAsal);

        const deterministicId = incidentData.incidentId
            || (incidentData.kodeTugas && incidentData.kodeTugas !== '-'
                ? `INC-${String(incidentData.kodeTugas).trim()}-${String(incidentData.kategoriTrouble || 'TROUBLE').toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`
                : `INC-${Date.now()}`);

        const fullIncident = {
            incidentId: deterministicId,
            id: deterministicId,
            kodeTugas: incidentData.kodeTugas || "-",
            isBalikan: isBalikanTrip,
            jenis: incidentData.jenis || "Kerusakan pada Kendaraan",
            kategoriTrouble: incidentData.kategoriTrouble || incidentData.jenis || "Kerusakan pada Kendaraan",
            lokasiKejadian: incidentData.lokasiKejadian || "Rest Area / Jalur Rute",
            waktuKejadian: incidentData.waktuKejadian ? this.formatStandardDateTime(incidentData.waktuKejadian) : this.formatStandardDateTime(),
            platNomor: incidentData.platNomor || incMaster.platNomor || "-",
            driver: incidentData.driver || incMaster.driver1 || incMaster.driver || "-",
            driverPhone: incidentData.driverPhone || incMaster.driverPhone || incMaster.driverPhone1 || "-",
            driver2: incidentData.driver2 || incMaster.driver2 || "-",
            driver2Phone: incidentData.driver2Phone || incMaster.driver2Phone || "-",
            vendor: resolvedVendor,
            tlc: resolvedTlc,
            rute: resolvedRute,
            deskripsi: incidentData.deskripsi || "Kejadian terdeteksi pada operasional.",
            dilaporkanOleh: incidentData.dilaporkanOleh || sessionStorage.getItem('jnt_active_username') || "Farizs Hakim",
            status: incidentData.status || "DALAM PENANGANAN",
            fotoKejadian: incidentData.fotoKejadian || [],
            fotoSelesai: incidentData.fotoSelesai || [],
            shiftId: shiftId,
            createdAt: new Date().toISOString(),
            history: [
                {
                    time: incidentData.waktuKejadian ? this.formatStandardDateTime(incidentData.waktuKejadian) : this.formatStandardDateTime(),
                    note: `Laporan incident ${incidentData.jenis || 'Trouble'} dikirim oleh ${incidentData.dilaporkanOleh || sessionStorage.getItem('jnt_active_username') || 'Operator'}`,
                    status: incidentData.status || "OPEN",
                    user: incidentData.dilaporkanOleh || sessionStorage.getItem('jnt_active_username') || "Operator"
                }
            ]
        };

        await this.saveDoc('troubles', fullIncident.incidentId, fullIncident, true);

        // Update status & alasan armada di Monitoring 4H + SLA Outbound/Balikan menjadi KENDALA jika insiden aktif
        if (!incidentData._skipTripStatusSync && incidentData.kodeTugas && fullIncident.status !== 'SUDAH SELESAI') {
            await this.updateTripStatus(incidentData.kodeTugas, 'KENDALA', {
                inputBy: fullIncident.dilaporkanOleh,
                alasan: fullIncident.jenis
            });
        }

        await this.logAuditEvent({
            waktu: fullIncident.waktuKejadian,
            operator: fullIncident.dilaporkanOleh,
            shiftId: shiftId,
            modul: "Trouble & Laka",
            kodeTugas: fullIncident.kodeTugas,
            aktivitas: `Melaporkan Incident: ${fullIncident.jenis}`
        });

        return fullIncident;
    },

    async updateIncidentStatus(incidentId, newStatus, note = "", user = "", restoreTripStatus = true, fotoSelesai = null, extraFotoKejadian = null) {
        const actualUser = sessionStorage.getItem('jnt_active_username') || user || "Operator";
        const data = await this.getDoc('troubles', incidentId);
        if (!data) {
            console.warn(`[TROUBLE] Incident with ID ${incidentId} not found.`);
            return null;
        }

        const history = Array.isArray(data.history) ? [...data.history] : [];
        const nowStr = this.formatStandardDateTime();
        history.push({
            time: nowStr,
            note: note || `Status diperbarui menjadi ${newStatus}`,
            status: newStatus,
            user: actualUser
        });

        const existingKejadian = Array.isArray(data.fotoKejadian) ? data.fotoKejadian : [];
        const existingSelesai = Array.isArray(data.fotoSelesai) ? data.fotoSelesai : [];

        const updatedData = {
            ...data,
            status: newStatus,
            fotoKejadian: extraFotoKejadian && Array.isArray(extraFotoKejadian) ? [...existingKejadian, ...extraFotoKejadian] : existingKejadian,
            fotoSelesai: fotoSelesai && Array.isArray(fotoSelesai) ? [...existingSelesai, ...fotoSelesai] : existingSelesai,
            history: history,
            updatedAt: new Date().toISOString()
        };

        await this.saveDoc('troubles', incidentId, updatedData, true);
        if (newStatus === 'SUDAH SELESAI' || newStatus === 'RESOLVED' || newStatus === 'SELESAI') {
            this.saveTroubleToHostingArchive(updatedData).catch(() => { });
        }

        // If completed/closed, restore monitoring and SLA (Outbound & Balikan) trip status ONLY if trip exists and restoreTripStatus is true
        if (restoreTripStatus && (newStatus === 'SUDAH SELESAI' || newStatus === 'RESOLVED' || newStatus === 'SELESAI') && data.kodeTugas && data.kodeTugas !== "-") {
            await this._restoreTripAfterTrouble(data.kodeTugas);
        }

        await this.logAuditEvent({
            waktu: nowStr,
            operator: actualUser,
            shiftId: this.getActiveShiftId(),
            modul: "Trouble & Laka",
            kodeTugas: data.kodeTugas || "-",
            aktivitas: `Update Status Incident ${incidentId} (${data.jenis || 'Incident'}) menjadi ${newStatus}`
        });

        return updatedData;
    },

    /**
     * Hapus laporan Trouble & Laka (Firestore + Cache Lokal + Arsip Hosting + Pemulihan Status Armada)
     */
    async deleteTroubleIncident(incidentId) {
        const targetId = String(incidentId || '').trim();
        if (!targetId) throw new Error('ID kejadian tidak valid.');

        const activeRole = (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_user_role') : '') || '';
        const normRole = this.normalizeRole ? this.normalizeRole(activeRole) : activeRole.toUpperCase();
        const allowedDeleteRoles = new Set(['DEVELOPER', 'OWNER', 'ADMIN', 'MANAGER', 'ASISTEN_MANAGER', 'SUPERVISOR']);
        if (!allowedDeleteRoles.has(normRole)) {
            throw new Error('⛔ Akses Ditolak: Hanya ADMIN / SUPERVISOR / MANAGEMENT yang dapat menghapus data Trouble & Laka.');
        }

        const localList = this.getLocalStore('troubles') || [];
        let targetDoc = localList.find(t => t && (t.incidentId === targetId || t.id === targetId || t._docId === targetId)) || null;
        if (!targetDoc) {
            try {
                targetDoc = await this.getDoc('troubles', targetId);
            } catch (_) { }
        }

        const docIdToDelete = (targetDoc && (targetDoc._docId || targetDoc.incidentId || targetDoc.id)) || targetId;
        const kodeTugas = (targetDoc && targetDoc.kodeTugas && targetDoc.kodeTugas !== '-') ? String(targetDoc.kodeTugas).trim() : '';
        const platNomor = (targetDoc && targetDoc.platNomor) ? targetDoc.platNomor : '-';
        const jenis = (targetDoc && (targetDoc.kategoriTrouble || targetDoc.jenis)) ? (targetDoc.kategoriTrouble || targetDoc.jenis) : 'Trouble/Laka';
        const wasOpen = targetDoc && targetDoc.status !== 'SUDAH SELESAI' && targetDoc.status !== 'SELESAI' && targetDoc.status !== 'RESOLVED';

        // 1. Hapus dari Firestore terlebih dahulu (Server ACK / RBAC enforced)
        await this.deleteDoc('troubles', docIdToDelete);
        if (targetId !== docIdToDelete) {
            await this.deleteDoc('troubles', targetId).catch(() => { });
        }

        // 2. Bersihkan cache RAM, localStorage, tombstone, dan hosting archive store
        this._markMiscDocDeleted('troubles', targetId);
        this._markMiscDocDeleted('troubles', docIdToDelete);
        const matchRemoved = (t) => !t || (t.incidentId !== targetId && t.id !== targetId && t._docId !== targetId && t.incidentId !== docIdToDelete && t.id !== docIdToDelete);
        if (this._cachedSubData && Array.isArray(this._cachedSubData.troubles)) {
            this._cachedSubData.troubles = this._cachedSubData.troubles.filter(matchRemoved);
        }
        if (this._hostingArchiveStore && this._hostingArchiveStore.troubles instanceof Map) {
            this._hostingArchiveStore.troubles.delete(targetId);
            this._hostingArchiveStore.troubles.delete(docIdToDelete);
            this._persistHostingArchiveToLocalCache('troubles');
        }
        try {
            if (typeof sessionStorage !== 'undefined') {
                const rawSess = sessionStorage.getItem('jnt_cache_troubles');
                if (rawSess) {
                    const arr = JSON.parse(rawSess);
                    if (Array.isArray(arr)) {
                        sessionStorage.setItem('jnt_cache_troubles', JSON.stringify(arr.filter(matchRemoved)));
                    }
                }
            }
            if (typeof localStorage !== 'undefined') {
                const rawCache = localStorage.getItem('jnt_cache_troubles');
                if (rawCache) {
                    const arr = JSON.parse(rawCache);
                    if (Array.isArray(arr)) {
                        localStorage.setItem('jnt_cache_troubles', JSON.stringify(arr.filter(matchRemoved)));
                    }
                }
            }
        } catch (_) { }

        // 3. Hapus juga dari arsip hosting cPanel (trouble_archive.php) di latar belakang
        if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
            this._getHostingAuthHeaders(true).then(headers => {
                if (!headers['Authorization']) return;
                return fetch('trouble_archive.php', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ action: 'delete', incidentIds: [targetId, docIdToDelete] })
                });
            }).catch(() => { });
        }

        // 4. Jika insiden yang dihapus masih aktif (KENDALA) dan tidak ada insiden aktif lain untuk kodeTugas tersebut,
        // pulihkan status armada di Monitoring 4H, Incoming & SLA (Outbound/Balikan) agar tidak tertahan di status KENDALA.
        if (wasOpen && kodeTugas) {
            const remainingOpen = (this.getLocalStore('troubles') || []).some(t =>
                t && t.kodeTugas === kodeTugas &&
                t.status !== 'SUDAH SELESAI' && t.status !== 'SELESAI' && t.status !== 'RESOLVED'
            );
            if (!remainingOpen) {
                try {
                    await this._restoreTripAfterTrouble(kodeTugas);
                } catch (_) { }
            }
        }

        this.notifyDataMutated({ colName: 'troubles', docId: docIdToDelete, action: 'delete', confirmed: true });

        await this.logAuditEvent({
            waktu: this.formatStandardDateTime(),
            operator: (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_active_username') : '') || 'Supervisor',
            shiftId: this.getActiveShiftId(),
            modul: 'Trouble & Laka',
            kodeTugas: kodeTugas || '-',
            aktivitas: `[HAPUS TROUBLE & LAKA] Menghapus laporan ${docIdToDelete} (${platNomor} • ${jenis})`
        }).catch(() => { });

        return true;
    },

    // ----------------------------------------------------
    // 7. SHIFT MANAGEMENT & AUDIT LOGS ENGINE
    // ----------------------------------------------------
    subscribeShifts(callback) {
        return this.createSub('shifts', (list) => {
            const sorted = [...list];
            sorted.sort((a, b) => (b.createdAt || b.shiftId || b.id || '').localeCompare(a.createdAt || a.shiftId || a.id || ''));
            callback(sorted);
        });
    },

    async saveActiveShift(shiftData) {
        const docId = shiftData.shiftId || shiftData.id;
        if (!docId) return;
        return this.saveDoc('shifts', docId, shiftData, true);
    },

    async startNewShift(shiftData) {
        const shifts = this.getLocalStore('shifts');

        if (!shiftData.operator1 || !shiftData.operator1.nama) {
            throw new Error("Operator 1 wajib diisi!");
        }
        if (!shiftData.operator2 || !shiftData.operator2.nama) {
            throw new Error("Operator 2 wajib diisi!");
        }
        if (shiftData.operator1.nama.trim().toLowerCase() === shiftData.operator2.nama.trim().toLowerCase()) {
            throw new Error("Operator 1 dan Operator 2 tidak boleh sama!");
        }

        // Deactivate existing active shifts & arsipkan ke shift_history.php di hosting
        for (const s of shifts) {
            if (s.status === 'AKTIF') {
                const endedShift = await this.saveDoc('shifts', s.shiftId || s.id, { status: 'COMPLETED', endedAt: new Date().toISOString() }, true);
                this.saveShiftToHostingHistory({ ...s, ...endedShift, status: 'COMPLETED' }).catch(() => { });
            }
        }

        const dateStr = shiftData.tanggal ? shiftData.tanggal.replace(/-/g, '') : new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const todayShifts = shifts.filter(s => (s.shiftId || s.id || '').includes(dateStr));
        const nextSeq = String(todayShifts.length + 1).padStart(2, '0');
        const newShiftId = shiftData.shiftId || `SHIFT-${dateStr}-${nextSeq}`;

        const isShift2 = String(shiftData.namaShift || '').includes('Shift 2') || shiftData.jamMulai === "20:30";
        const jamMulaiVal = isShift2 ? "20:30" : "08:30";
        const jamSelesaiVal = isShift2 ? "08:30" : "20:30";
        const defaultNamaShift = isShift2
            ? `Shift 2 (20:30 - 08:30 WIB)`
            : `Shift 1 (08:30 - 20:30 WIB)`;

        const newShiftObj = {
            id: newShiftId,
            shiftId: newShiftId,
            tanggal: shiftData.tanggal || new Date().toISOString().slice(0, 10),
            namaShift: defaultNamaShift,
            jamMulai: jamMulaiVal,
            jamSelesai: jamSelesaiVal,
            status: "AKTIF",
            operator1: {
                nama: shiftData.operator1.nama,
                role: shiftData.operator1.role || "Operator Utama",
                tugas: shiftData.operator1.tugas || "Monitoring 4 Jam"
            },
            operator2: {
                nama: shiftData.operator2.nama,
                role: shiftData.operator2.role || "Operator Pendamping",
                tugas: shiftData.operator2.tugas || "SLA"
            },
            ...(shiftData.handoverFrom ? {
                handoverFrom: shiftData.handoverFrom,
                handoverNote: shiftData.handoverNote || "Pergantian Shift Operasional",
                handoverTime: shiftData.handoverTime ? this.formatStandardDateTime(shiftData.handoverTime) : this.formatStandardDateTime()
            } : {}),
            createdAt: new Date().toISOString()
        };

        sessionStorage.setItem('jnt_active_shift_id', newShiftId);
        // FIREBASE-ONLY: Tidak menyimpan shift ID ke localStorage.

        await this.saveDoc('shifts', newShiftId, newShiftObj, true);

        await this.logAuditEvent({
            waktu: this.formatStandardDateTime(),
            operator: shiftData.operator1.nama,
            shiftId: newShiftId,
            modul: "Shift Management",
            kodeTugas: "-",
            aktivitas: `Mulai Shift Baru (${newShiftId} - ${newShiftObj.operator1.nama} [${newShiftObj.operator1.tugas}] & ${newShiftObj.operator2.nama} [${newShiftObj.operator2.tugas}])`
        });

        return newShiftObj;
    },

    async switchShift(shiftId, newOp1, newOp2, op1Tugas, op2Tugas, reason = "Pergantian Shift Operasional", jamMulai = "20:30", jamSelesai = "08:30") {
        const shifts = this.getLocalStore('shifts');
        const currentShift = shifts.find(s => (s.shiftId === shiftId || s.id === shiftId));

        let prevOpNames = "Operator Sebelumnya";
        const activeUserName = sessionStorage.getItem('jnt_active_username') || "Farizs Hakim";
        const realOps = this.getRealOperatorNames();
        const fallbackOp2 = realOps.find(n => n.toLowerCase() !== activeUserName.toLowerCase()) || realOps[0] || "-";
        if (currentShift) {
            const op1Prev = currentShift.operator1 ? currentShift.operator1.nama : activeUserName;
            const op2Prev = currentShift.operator2 ? currentShift.operator2.nama : fallbackOp2;
            prevOpNames = `${op1Prev} & ${op2Prev}`;
            await this.saveDoc('shifts', shiftId, { status: 'COMPLETED', endedAt: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) }, true);
        }

        const todayStr = new Date().toISOString().slice(0, 10);
        const isShift2 = jamMulai === "20:30" || String(jamMulai || '').includes('Shift 2');
        const resolvedMulai = isShift2 ? "20:30" : "08:30";
        const resolvedSelesai = isShift2 ? "08:30" : "20:30";
        const nextNamaShift = isShift2
            ? `Shift 2 (20:30 - 08:30 WIB)`
            : `Shift 1 (08:30 - 20:30 WIB)`;
        const nextShift = await this.startNewShift({
            tanggal: todayStr,
            namaShift: nextNamaShift,
            jamMulai: resolvedMulai,
            jamSelesai: resolvedSelesai,
            operator1: { nama: newOp1, role: "Operator Utama", tugas: op1Tugas || "Monitoring 4 Jam" },
            operator2: { nama: newOp2, role: "Operator Pendamping", tugas: op2Tugas || "SLA" },
            handoverFrom: prevOpNames,
            handoverNote: reason,
            handoverTime: this.formatStandardDateTime()
        });

        await this.logAuditEvent({
            waktu: this.formatStandardDateTime(),
            operator: newOp1,
            shiftId: nextShift.shiftId,
            modul: "Shift Management",
            kodeTugas: "-",
            aktivitas: `Pergantian Shift Operasional (${reason}): ${newOp1} & ${newOp2}`
        });

        return nextShift;
    },

    async endActiveShift(shiftId) {
        const id = shiftId || this.getActiveShiftId();
        const existingShift = (this.getLocalStore('shifts') || []).find(s => (s.shiftId || s.id) === id) || {};
        const updated = await this.saveDoc('shifts', id, {
            status: 'COMPLETED',
            endedAt: new Date().toISOString()
        }, true);
        this.saveShiftToHostingHistory({ ...existingShift, ...updated, status: 'COMPLETED' }).catch(() => { });

        await this.logAuditEvent({
            waktu: this.formatStandardDateTime(),
            operator: sessionStorage.getItem('jnt_active_username') || "System",
            shiftId: id,
            modul: "Shift Management",
            kodeTugas: "-",
            aktivitas: `Shift Operasional (${id}) Telah Diakhiri (Status: COMPLETED)`
        });

        return updated;
    },

    getSynthesizedAuditLogs() {
        const rawLogs = this.getLocalStore('audit_logs') || [];
        const monList = this.getLocalStore('monitoring_4h') || [];
        const slaList = this.getLocalStore('sla_outbound') || [];
        const slaRetList = this.getLocalStore('sla_return') || [];
        const troubleList = this.getLocalStore('troubles') || [];
        const shiftList = this.getLocalStore('shifts') || [];
        const activeShiftId = this.getActiveShiftId();
        const activeUser = sessionStorage.getItem('jnt_active_username') || 'Farizs Hakim';

        const map = new Map();
        rawLogs.forEach(l => {
            const key = l.id || `${l.modul}-${l.kodeTugas}-${l.waktu}-${l.aktivitas}`;
            map.set(key, l);
        });

        // Synthesize from monitoring_4h (trip + slots)
        monList.forEach(m => {
            const kode = m.kodeTugas || m.id || '-';
            const sId = m.shiftId || activeShiftId;
            const op = m.lastUpdateBy || m.inputBy || activeUser;
            const rute = m.trip || m.namaRute || m.tlc || '-';
            const plat = m.platNomor || '-';

            if (m.slots && typeof m.slots === 'object') {
                Object.entries(m.slots).forEach(([slotKey, slotVal]) => {
                    if (slotVal && (slotVal.lokasi || slotVal.statusUpdate === 'SUDAH UPDATE')) {
                        const synId = `SYN-MON-${kode}-${slotKey}`;
                        if (!map.has(synId)) {
                            const waktuStr = slotVal.jamUpdateAktual || slotVal.checkinTime || m.lastUpdateTime || m.jamBerangkat || '-';
                            const parsedDate = this.parseMonitoringDate ? this.parseMonitoringDate(waktuStr) : null;
                            map.set(synId, {
                                id: synId,
                                createdAt: parsedDate ? parsedDate.getTime() : Date.now() - 3600000,
                                waktu: waktuStr,
                                operator: slotVal.inputBy || op,
                                shiftId: slotVal.shiftId || sId,
                                modul: 'Monitoring 4H',
                                kodeTugas: kode,
                                aktivitas: `Update Slot [${slotKey}] Armada ${plat} (${rute}) → Posisi: ${slotVal.lokasi}${slotVal.keterangan ? ' (' + slotVal.keterangan + ')' : ''}`
                            });
                        }
                    }
                });
            } else {
                const synId = `SYN-MON-INIT-${kode}`;
                if (!map.has(synId)) {
                    const waktuStr = m.lastUpdateTime || m.jamBerangkat || '-';
                    const parsedDate = this.parseMonitoringDate ? this.parseMonitoringDate(waktuStr) : null;
                    map.set(synId, {
                        id: synId,
                        createdAt: parsedDate ? parsedDate.getTime() : Date.now() - 7200000,
                        waktu: waktuStr,
                        operator: op,
                        shiftId: sId,
                        modul: 'Monitoring 4H',
                        kodeTugas: kode,
                        aktivitas: `Registrasi Monitoring 4 Jam Armada ${plat} (${rute}) — Status: ${m.statusPerjalanan || 'ON PROGRESS'}`
                    });
                }
            }
        });

        // Synthesize from sla_outbound
        slaList.forEach(s => {
            const kode = s.kodeTugas || s.id || '-';
            const synId = `SYN-SLA-OUT-${kode}`;
            if (!map.has(synId)) {
                const waktuStr = s.jamSampaiAktual || s.jamBerangkat || '-';
                const parsedDate = this.parseMonitoringDate ? this.parseMonitoringDate(waktuStr) : null;
                const statusSla = s.statusSla || s.status || 'BERJALAN';
                map.set(synId, {
                    id: synId,
                    createdAt: parsedDate ? parsedDate.getTime() : Date.now() - 5400000,
                    waktu: waktuStr,
                    operator: s.inputBy || activeUser,
                    shiftId: s.shiftId || activeShiftId,
                    modul: 'SLA Vendor',
                    kodeTugas: kode,
                    aktivitas: `SLA Outbound ${s.platNomor || '-'} (${s.trip || s.namaRute || '-'} • ${s.vendor || '-'}) — Status: ${statusSla}`
                });
            }
        });

        // Synthesize from sla_return
        slaRetList.forEach(r => {
            const kode = r.kodeTugas || r.id || '-';
            const synId = `SYN-SLA-RET-${kode}`;
            if (!map.has(synId)) {
                const waktuStr = r.jamSampaiJkt || r.jamBerangkatBalik || '-';
                const parsedDate = this.parseMonitoringDate ? this.parseMonitoringDate(waktuStr) : null;
                map.set(synId, {
                    id: synId,
                    createdAt: parsedDate ? parsedDate.getTime() : Date.now() - 4800000,
                    waktu: waktuStr,
                    operator: r.inputBy || activeUser,
                    shiftId: r.shiftId || activeShiftId,
                    modul: 'SLA Vendor',
                    kodeTugas: kode,
                    aktivitas: `SLA Armada Balikan ${r.platNomor || '-'} (${r.trip || '-'}) — Status: ${r.statusSla || r.status || 'BERJALAN'}`
                });
            }
        });

        // Synthesize from troubles
        troubleList.forEach(t => {
            const incId = t.incidentId || t.id || '-';
            const synId = `SYN-TRB-${incId}`;
            if (!map.has(synId)) {
                const waktuStr = t.waktuKejadian || '-';
                const parsedDate = this.parseMonitoringDate ? this.parseMonitoringDate(waktuStr) : null;
                map.set(synId, {
                    id: synId,
                    createdAt: parsedDate ? parsedDate.getTime() : Date.now() - 1800000,
                    waktu: waktuStr,
                    operator: t.dilaporkanOleh || activeUser,
                    shiftId: t.shiftId || activeShiftId,
                    modul: 'Trouble & Laka',
                    kodeTugas: t.kodeTugas || incId,
                    aktivitas: `${t.jenis || 'Trouble'}: ${t.kategoriTrouble || t.deskripsi || '-'} di ${t.lokasiKejadian || '-'} [${t.status || 'OPEN'}]`
                });
            }
        });

        // Synthesize from shifts
        shiftList.forEach(sh => {
            const sId = sh.shiftId || sh.id || '-';
            const synId = `SYN-SHF-${sId}`;
            if (!map.has(synId)) {
                const op1 = sh.operator1 ? sh.operator1.nama : activeUser;
                const op2 = sh.operator2 ? sh.operator2.nama : '-';
                map.set(synId, {
                    id: synId,
                    createdAt: sh.createdAt ? new Date(sh.createdAt).getTime() : Date.now() - 10000000,
                    waktu: sh.handoverTime || `${sh.tanggal || ''} ${sh.jamMulai || '08:00'}`,
                    operator: op1,
                    shiftId: sId,
                    modul: 'Shift Management',
                    kodeTugas: '-',
                    aktivitas: `Penugasan Shift ${sId} (${sh.namaShift || 'Operasional'}) — Op 1: ${op1}, Op 2: ${op2} [${sh.status || 'AKTIF'}]`
                });
            }
        });

        const combined = Array.from(map.values());
        combined.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || String(b.waktu || '').localeCompare(String(a.waktu || '')));
        return combined;
    },

    calculateShiftMetrics(shiftId) {
        const DEMO_TRIP_IDS = new Set([
            'DBGX2610020001', 'DBGX2610020002', 'DBGX2610020003',
            'DBGX2610020004', 'DBGX2610020005', 'DBGX2610020006',
            '4234234', 'DBDBDBDB'
        ]);
        const activeShiftId = this.getActiveShiftId();
        const targetShiftId = shiftId || activeShiftId;
        const monList = (this.getLocalStore('monitoring_4h') || []).filter(m => !DEMO_TRIP_IDS.has(m.kodeTugas || m.id));
        const slaList = (this.getLocalStore('sla_outbound') || []).filter(s => !DEMO_TRIP_IDS.has(s.kodeTugas || s.id));
        const slaRetList = (this.getLocalStore('sla_return') || []).filter(r => !DEMO_TRIP_IDS.has(r.kodeTugas || r.id));
        const troubleList = (this.getLocalStore('troubles') || []).filter(t => !DEMO_TRIP_IDS.has(t.kodeTugas));
        const shiftList = this.getLocalStore('shifts') || [];
        const allLogs = this.getSynthesizedAuditLogs();

        const currentShift = shiftList.find(s => s.shiftId === targetShiftId || s.id === targetShiftId) || this.getActiveShift();
        const isTargetActive = !shiftId || targetShiftId === activeShiftId || (currentShift && currentShift.status === 'AKTIF') || shiftList.length <= 1;

        const op1Nama = currentShift && currentShift.operator1 ? currentShift.operator1.nama.toLowerCase() : '';
        const op2Nama = currentShift && currentShift.operator2 ? currentShift.operator2.nama.toLowerCase() : '';

        // Filter or use full operational dataset for active shift so it is 100% synced with Monitoring 4H & SLA Vendor
        const relevantMon = isTargetActive
            ? monList
            : monList.filter(m => m.shiftId === targetShiftId || (m.slots && Object.values(m.slots).some(s => s && s.shiftId === targetShiftId)));

        const relevantSla = isTargetActive
            ? slaList
            : slaList.filter(s => s.shiftId === targetShiftId);

        const relevantSlaRet = isTargetActive
            ? slaRetList
            : slaRetList.filter(r => r.shiftId === targetShiftId);

        const relevantTrouble = isTargetActive
            ? troubleList
            : troubleList.filter(t => t.shiftId === targetShiftId);

        const shiftLogs = isTargetActive
            ? allLogs
            : allLogs.filter(l => l.shiftId === targetShiftId);

        // 1. Monitoring 4H Breakdown
        let monFilledSlots = 0;
        let monCompletedCount = 0;
        let monOnProgressCount = 0;
        let monWaitingSlotCount = 0;
        let monKendalaCount = 0;

        const currentSlotKey = this.determineActiveSlot ? this.determineActiveSlot(new Date()) : '08:00';

        relevantMon.forEach(m => {
            let hasArrivalSlot = false;
            if (m.slots && typeof m.slots === 'object') {
                Object.values(m.slots).forEach(slot => {
                    if (slot && (slot.lokasi || slot.statusUpdate === 'SUDAH UPDATE' || slot.checkinTime || slot.jamUpdateAktual)) {
                        monFilledSlots++;
                        const lokUpper = String(slot.lokasi || '').toUpperCase().trim();
                        const ketUpper = String(slot.keterangan || '').toUpperCase();
                        if (!lokUpper.startsWith('OUT') && (lokUpper === 'IN' || lokUpper.startsWith('IN ') || lokUpper.includes('SAMPAI') || ketUpper.includes('SAMPAI') || slot.jenisUpdate === 'Sampai')) {
                            hasArrivalSlot = true;
                        }
                    }
                });
            }
            const cleanArr = (m.jamSampaiAktual && !/^(kosong|belum|nihil|onroad|on\s*road|-|—|null|undefined|n\/a)$/i.test(String(m.jamSampaiAktual).trim())) ? String(m.jamSampaiAktual).trim() : '';
            const stUpper = String(m.statusPerjalanan || m.status || '').toUpperCase();
            if (stUpper === 'KENDALA' || stUpper === 'TROUBLE') {
                monKendalaCount++;
            } else if (stUpper === 'COMPLETED' || stUpper === 'SUDAH SELESAI' || stUpper === 'IN' || hasArrivalSlot || cleanArr) {
                monCompletedCount++;
            } else {
                monOnProgressCount++;
                const curSlotObj = m.slots && m.slots[currentSlotKey];
                if (!curSlotObj || !curSlotObj.lokasi) {
                    monWaitingSlotCount++;
                }
            }
        });

        const totalMon = Math.max(monFilledSlots, relevantMon.length);

        // 2. SLA Vendor Breakdown (Unified Formula with SLA Vendor & Dashboard)
        let slaOnTimeCount = 0;
        let slaLateCount = 0;
        let slaRunningCount = 0;

        relevantSla.forEach(s => {
            const st = String(s.statusSla || s.statusSLA || s.status || '').toUpperCase().trim();
            const targetH = this.resolveEffectiveTargetSLAHours ? this.resolveEffectiveTargetSLAHours(s) : (parseFloat(s.targetSLAHours || s.targetSLAOutboundHours) || 16);
            let cleanArr = (s.jamSampaiAktual && !/^(kosong|belum|nihil|onroad|on\s*road|-|—|null|undefined|n\/a)$/i.test(String(s.jamSampaiAktual).trim()))
                ? String(s.jamSampaiAktual).trim()
                : '';
            if (cleanArr && this.normalizeArrivalAgainstDeparture) {
                cleanArr = this.normalizeArrivalAgainstDeparture(s.jamBerangkat, cleanArr, targetH, s.slots || null);
            }

            if (st === 'KENDALA') {
                slaLateCount++;
            } else if (cleanArr && s.jamBerangkat && window.SLACountdownEngine) {
                const state = window.SLACountdownEngine.calculateSLAState(s.jamBerangkat, targetH, cleanArr);
                if (state && state.isOverdue) slaLateCount++;
                else slaOnTimeCount++;
            } else if ((s.lateMinutes !== undefined && Number(s.lateMinutes) > 0) || st.includes('LATE') || st.includes('TERLAMBAT')) {
                slaLateCount++;
            } else if (cleanArr || st === 'ON TIME' || st === 'COMPLETED' || st === 'SUDAH SELESAI') {
                slaOnTimeCount++;
            } else if (s.jamBerangkat && window.SLACountdownEngine) {
                const state = window.SLACountdownEngine.calculateSLAState(s.jamBerangkat, targetH, '');
                if (state && state.isOverdue) slaLateCount++;
                else slaRunningCount++;
            } else {
                slaRunningCount++;
            }
        });

        const totalSla = relevantSla.length + relevantSlaRet.length;

        // 3. Trouble & Laka Breakdown
        let troubleOpenCount = 0;
        let troubleResolvedCount = 0;
        relevantTrouble.forEach(t => {
            const st = String(t.status || '').toUpperCase();
            if (st === 'SUDAH SELESAI' || st === 'SELESAI' || st === 'CLOSED') {
                troubleResolvedCount++;
            } else {
                troubleOpenCount++;
            }
        });
        const totalTrouble = relevantTrouble.length;

        // 4. Total Unique Trips across Monitoring & SLA
        const uniqueTripSet = new Set();
        relevantMon.forEach(m => { if (m.kodeTugas || m.id) uniqueTripSet.add(m.kodeTugas || m.id); });
        relevantSla.forEach(s => { if (s.kodeTugas || s.id) uniqueTripSet.add(s.kodeTugas || s.id); });
        const totalTrips = uniqueTripSet.size;

        // 5. Total Operational Transactions
        const totalTransactions = totalMon + totalSla + totalTrouble;

        // 6. Operator Attribution
        let op1Actions = 0;
        let op2Actions = 0;
        shiftLogs.forEach(l => {
            const opName = (l.operator || '').toLowerCase();
            if (op1Nama && opName.includes(op1Nama)) op1Actions++;
            else if (op2Nama && opName.includes(op2Nama)) op2Actions++;
        });

        if (op1Actions === 0 && op2Actions === 0) {
            op1Actions = totalMon + totalTrouble;
            op2Actions = totalSla;
        } else if (op2Actions === 0 && totalSla > 0) {
            op2Actions = totalSla;
        }

        return {
            shiftId: targetShiftId,
            totalTrips: totalTrips,
            totalTransactions: totalTransactions,
            monTotalTrips: relevantMon.length,
            monCheckins: totalMon,
            monFilledSlots: monFilledSlots,
            monCompleted: monCompletedCount,
            monOnProgress: monOnProgressCount,
            monWaitingSlot: monWaitingSlotCount,
            monKendala: monKendalaCount,
            slaUpdates: totalSla,
            slaOutboundCount: relevantSla.length,
            slaReturnCount: relevantSlaRet.length,
            slaOnTime: slaOnTimeCount,
            slaLate: slaLateCount,
            slaRunning: slaRunningCount,
            incidents: totalTrouble,
            incidentsOpen: troubleOpenCount,
            incidentsResolved: troubleResolvedCount,
            op1Actions: op1Actions,
            op2Actions: op2Actions,
            shiftLogs: shiftLogs
        };
    },

    subscribeAuditLogs(callback) {
        const emit = (serverLogs = null) => {
            const local = this.getLocalStore('audit_logs') || [];
            const map = new Map();
            local.forEach(i => { if (i.id) map.set(i.id, i); });
            if (Array.isArray(serverLogs)) {
                serverLogs.forEach(i => { if (i.id) map.set(i.id, { ...(map.get(i.id) || {}), ...i }); });
            }
            const rawList = Array.from(map.values());
            rawList.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || (b.waktu || '').localeCompare(a.waktu || ''));
            const final100 = rawList.slice(0, 100);
            this.saveLocalStore('audit_logs', final100);
            const fullSynthesized = this.getSynthesizedAuditLogs().slice(0, 150);
            callback(fullSynthesized);
        };

        // 1. Tampilkan data lokal segera (0ms latency)
        emit();

        // 2. Ambil log terbaru dari endpoint cPanel (log_audit.php)
        const fetchServerLogs = async () => {
            try {
                const headers = {};
                if (window.auth && window.auth.currentUser && !window.auth.currentUser.isAnonymous) {
                    const tok = await window.auth.currentUser.getIdToken();
                    if (tok) headers['Authorization'] = `Bearer ${tok}`;
                }
                const res = await fetch('log_audit.php?limit=100', { headers });
                const data = await res.json();
                if (data && data.success && Array.isArray(data.logs)) {
                    emit(data.logs);
                }
            } catch (err) {
                console.debug('[AUDIT] log_audit.php notice:', err.message);
            }
        };

        fetchServerLogs();

        // 3. Listener update event lokal (untuk semua perubahan koleksi)
        const onDataUpdated = () => {
            emit();
        };
        window.addEventListener('jnt_data_updated', onDataUpdated);

        // 4. Polling ringan setiap 30 detik
        const intervalId = setInterval(fetchServerLogs, 30000);

        return () => {
            window.removeEventListener('jnt_data_updated', onDataUpdated);
            clearInterval(intervalId);
        };
    },

    async logAuditEvent(auditObj) {
        const nowMs = Date.now();
        const entry = {
            id: `AUDIT-${nowMs}-${Math.floor(Math.random() * 1000)}`,
            createdAt: auditObj.createdAt || nowMs,
            waktu: auditObj.waktu || new Date().toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }),
            operator: auditObj.operator || "System",
            shiftId: auditObj.shiftId || this.getActiveShiftId(),
            modul: auditObj.modul || "General",
            kodeTugas: auditObj.kodeTugas || "-",
            aktivitas: auditObj.aktivitas || ""
        };

        // 1. Simpan ke Local Storage (untuk respons instan UI dan mode offline)
        try {
            const localList = this.getLocalStore('audit_logs') || [];
            localList.unshift(entry);
            if (localList.length > 200) localList.length = 200;
            this.saveLocalStore('audit_logs', localList);
            window.dispatchEvent(new CustomEvent('jnt_data_updated', { detail: { colName: 'audit_logs', docId: entry.id, data: entry } }));
        } catch (e) {
            console.warn('[AUDIT] LOCAL STORAGE WARNING:', e.message);
        }

        // 2. Simpan ke cPanel Hosting (log_audit.php) — Menghemat kuota Firestore Write
        try {
            const headers = { 'Content-Type': 'application/json' };
            if (window.auth && window.auth.currentUser && !window.auth.currentUser.isAnonymous) {
                try {
                    const tok = await window.auth.currentUser.getIdToken();
                    if (tok) headers['Authorization'] = `Bearer ${tok}`;
                } catch (_) { }
            }
            fetch('log_audit.php', {
                method: 'POST',
                headers,
                body: JSON.stringify(entry)
            }).catch(err => {
                console.debug('[AUDIT] cPanel write notice:', err.message);
            });
        } catch (err) {
            console.debug('[AUDIT] Fetch dispatch notice:', err.message);
        }

        return entry;
    },

    // ----------------------------------------------------
    // 8. USERS CRUD & FIREBASE AUTHENTICATION IDENTITY ENGINE
    // ----------------------------------------------------
    subscribeUsers(callback) {
        const DUMMY_USERNAMES = new Set(['rina', 'rinamarlina', 'dedi', 'dedisetiawan', 'budi', 'budisantoso', 'hamdan', 'rizky', 'devoleper']);
        const DUMMY_FULLNAMES = new Set(['rina marlina', 'dedi setiawan', 'budi santoso', 'hamdan hamdani', 'rizky ramadhan', 'developer admin']);

        return this.createSub('users', (rawList) => {
            const byUname = new Map();
            (rawList || []).forEach(u => {
                if (!u) return;
                const uname = String(u.username || u.id || '').toLowerCase().trim();
                const fname = String(u.fullname || '').toLowerCase().trim();
                if (!uname) return;
                if (DUMMY_USERNAMES.has(uname) || DUMMY_FULLNAMES.has(fname)) return;
                // Skip pure UID duplicate docs that have no username field if we already have the username doc
                const key = String(u.username || '').toLowerCase().trim() || uname;
                const prev = byUname.get(key) || {};
                const prevLastSeen = Number(prev.lastSeen || 0);
                const curLastSeen = Number(u.lastSeen || 0);
                const mergedLastSeen = Math.max(prevLastSeen, curLastSeen) || undefined;
                const mergedLastLogin = (curLastSeen >= prevLastSeen ? (u.lastLogin || prev.lastLogin) : (prev.lastLogin || u.lastLogin)) || '';
                byUname.set(key, {
                    ...prev,
                    ...u,
                    username: key,
                    uid: u.uid || prev.uid || (u.id !== key ? u.id : prev.id) || key,
                    role: this.normalizeRole(u.role || prev.role),
                    ...(mergedLastSeen ? { lastSeen: mergedLastSeen } : {}),
                    ...(mergedLastLogin ? { lastLogin: mergedLastLogin } : {})
                });
            });

            // Pastikan user yang sedang login saat ini selalu terdaftar & sinkron di daftar pengguna
            const activeLogin = (sessionStorage.getItem('jnt_username_login') || '').toLowerCase().trim();
            const activeFullname = (sessionStorage.getItem('jnt_active_username') || '').trim();
            if (activeLogin && !DUMMY_USERNAMES.has(activeLogin) && !byUname.has(activeLogin)) {
                byUname.set(activeLogin, {
                    id: activeLogin,
                    uid: sessionStorage.getItem('jnt_user_uid') || activeLogin,
                    username: activeLogin,
                    fullname: activeFullname || activeLogin,
                    email: sessionStorage.getItem('jnt_user_email') || `${activeLogin}@jtexpress.co.id`,
                    phone: sessionStorage.getItem('jnt_user_phone') || '-',
                    role: this.normalizeRole(sessionStorage.getItem('jnt_user_role') || 'ADMIN'),
                    tlc: sessionStorage.getItem('jnt_user_tlc') || 'Head Office Jakarta',
                    status: 'Aktif'
                });
            }

            const deduped = Array.from(byUname.values());
            this.saveLocalStore('users', deduped);
            callback(deduped);
        });
    },

    normalizeRole(roleStr) {
        if (!roleStr) return 'STAFF_VEHICLE_DISPATCH';
        const r = String(roleStr).toUpperCase().trim().replace(/[\s\-]+/g, '_');
        if (r === 'DEVELOPER' || r === 'DEV' || r.includes('DEVELOPER')) return 'DEVELOPER';
        if (r === 'OWNER' || r.includes('OWNER')) return 'OWNER';
        if (r === 'ADMIN' || r === 'ADMINISTRATOR') return 'ADMIN';
        if (r === 'ASISTEN_MANAGER' || r === 'ASSISTANT_MANAGER' || r === 'ASMEN' || r.includes('ASISTEN')) return 'ASISTEN_MANAGER';
        if (r === 'MANAGER' || r.includes('MANAGER')) return 'MANAGER';
        if (r === 'SUPERVISOR' || r === 'SPV' || r.includes('SUPERVISOR') || r.includes('SPV')) return 'SUPERVISOR';
        if (r === 'FINANCE' || r.includes('FINANCE') || r.includes('KEUANGAN')) return 'FINANCE';
        if (r === 'VENDOR' || r.includes('VENDOR') || r.includes('3PL')) return 'VENDOR';
        if (r === 'STAFF_VEHICLE_DISPATCH' || r.includes('DISPATCH') || r.includes('STAFF') || r.includes('OPERATOR') || r.includes('MONITORING') || r.includes('SLA')) {
            return 'STAFF_VEHICLE_DISPATCH';
        }
        return 'STAFF_VEHICLE_DISPATCH';
    },

    formatRoleLabel(roleStr) {
        const norm = this.normalizeRole(roleStr);
        const labels = {
            'DEVELOPER': 'Developer',
            'OWNER': 'Owner',
            'ADMIN': 'Admin',
            'MANAGER': 'Manager',
            'ASISTEN_MANAGER': 'Asisten Manager',
            'SUPERVISOR': 'Supervisor (SPV)',
            'FINANCE': 'Finance',
            'VENDOR': 'Vendor',
            'STAFF_VEHICLE_DISPATCH': 'Staff Vehicle Dispatch'
        };
        return labels[norm] || 'Staff Vehicle Dispatch';
    },

    async resolveEmailFromIdentifier(identifier) {
        if (!identifier) return '';
        const idTrim = String(identifier).trim();
        if (idTrim.includes('@')) return idTrim.toLowerCase();

        const uname = idTrim.toLowerCase();

        // ── 1. Cek cache localStorage (disimpan saat buat akun) ──
        try {
            const emailCache = JSON.parse(localStorage.getItem('jnt_email_map') || '{}');
            if (emailCache[uname]) return emailCache[uname].toLowerCase();
        } catch (_) { }

        // ── 2. Cek localStorage users ──
        const localUsers = this.getLocalStore('users') || [];
        const found = localUsers.find(u => (u.username || '').toLowerCase() === uname || (u.email || '').toLowerCase().startsWith(uname + '@'));
        if (found && (found.email || found.emailPerusahaan)) {
            return (found.email || found.emailPerusahaan).toLowerCase();
        }

        // ── 3. Cek minimal lookup doc (/user_lookup/{username}) lalu fallback users jika sudah login ──
        if (window.db) {
            try {
                const lookupSnap = await window.db.collection('user_lookup').doc(uname).get();
                if (lookupSnap.exists) {
                    const lEmail = String((lookupSnap.data() || {}).email || '').toLowerCase().trim();
                    if (lEmail && lEmail.includes('@')) {
                        try {
                            const cache = JSON.parse(localStorage.getItem('jnt_email_map') || '{}');
                            cache[uname] = lEmail;
                            localStorage.setItem('jnt_email_map', JSON.stringify(cache));
                        } catch (_) { }
                        return lEmail;
                    }
                }
            } catch (_) { }

            if (window.auth && window.auth.currentUser && !window.auth.currentUser.isAnonymous) {
                try {
                    const snapshot = await window.db.collection('users').get();
                    if (!snapshot.empty) {
                        for (const doc of snapshot.docs) {
                            const data = doc.data();
                            const docUsername = (data.username || '').toLowerCase();
                            const docId = (doc.id || '').toLowerCase();
                            const docEmail = (data.email || data.emailPerusahaan || '').toLowerCase();
                            if (docUsername === uname || docId === uname || docEmail.startsWith(uname + '@')) {
                                if (docEmail) {
                                    try {
                                        const cache = JSON.parse(localStorage.getItem('jnt_email_map') || '{}');
                                        cache[uname] = docEmail;
                                        localStorage.setItem('jnt_email_map', JSON.stringify(cache));
                                    } catch (_) { }
                                    return docEmail;
                                }
                            }
                        }
                    }
                } catch (e) {
                    console.warn('resolveEmailFromIdentifier firestore scan failed:', e);
                }
            }
        }

        // ── 4. Fallback terakhir: pakai domain @jtexpress.co.id ──
        // (Ini hanya akan benar jika email memang pakai domain perusahaan)
        return `${uname}@jtexpress.co.id`;
    },

    async getUserProfileByUid(uid) {
        if (!uid) return null;
        let profile = null;
        if (window.db) {
            try {
                const snap = await window.db.collection('users').doc(uid).get();
                if (snap.exists) {
                    profile = snap.data();
                } else {
                    const snapshot = await window.db.collection('users').get();
                    if (!snapshot.empty) {
                        for (const doc of snapshot.docs) {
                            const data = doc.data();
                            if (data.uid === uid || data.id === uid || doc.id === uid) {
                                profile = data;
                                break;
                            }
                        }
                    }
                }
            } catch (e) { }
        }
        if (!profile) {
            const localUsers = this.getLocalStore('users') || [];
            profile = localUsers.find(u => u.uid === uid || u.id === uid);
        }
        return profile;
    },

    async getUserProfileByUsername(username) {
        if (!username) return null;
        const uname = username.toLowerCase().trim();
        const localUsers = this.getLocalStore('users') || [];
        let profile = localUsers.find(u => (u.username || '').toLowerCase() === uname || (u.id || '').toLowerCase() === uname);

        if (!profile && window.db) {
            try {
                const snapshot = await window.db.collection('users').get();
                if (!snapshot.empty) {
                    for (const doc of snapshot.docs) {
                        const data = doc.data();
                        const docUsername = (data.username || '').toLowerCase();
                        const docId = (doc.id || '').toLowerCase();
                        const docUid = (data.uid || '').toLowerCase();
                        if (docUsername === uname || docId === uname || docUid === uname) {
                            profile = data;
                            break;
                        }
                    }
                }
            } catch (e) { }
        }
        return profile;
    },

    async loginWithFirebaseAuth(identifier, password) {
        if (!identifier || !password) {
            throw new Error("Username/Email dan Password wajib diisi!");
        }
        if (!window.auth) {
            throw new Error("Firebase Auth SDK belum diinisialisasi.");
        }

        const email = await this.resolveEmailFromIdentifier(identifier);

        try {
            const userCredential = await window.auth.signInWithEmailAndPassword(email, password);
            const user = userCredential.user;

            let profile = await this.getUserProfileByUid(user.uid);

            if (!profile) {
                const uname = identifier.includes('@') ? identifier.split('@')[0].toLowerCase() : identifier.toLowerCase();
                const legacyProfile = await this.getUserProfileByUsername(uname);

                if (legacyProfile) {
                    profile = {
                        ...legacyProfile,
                        uid: user.uid,
                        id: user.uid,
                        email: user.email || legacyProfile.email || email,
                        migratedToFirebaseAuth: true,
                        migratedAt: new Date().toISOString()
                    };
                    await this.saveDoc('users', user.uid, profile, true);
                    console.log(`[AUTH] Migrated legacy profile to UID: ${user.uid}`);
                } else {
                    await window.auth.signOut();
                    throw new Error("Akun belum terdaftar resmi di database sistem. Hubungi Administrator.");
                }
            }

            if ((profile.status || 'Aktif').toLowerCase() === 'nonaktif' || (profile.status || '').toLowerCase() === 'inactive') {
                await window.auth.signOut();
                throw new Error("Akun Anda berstatus Nonaktif. Silakan hubungi Administrator.");
            }

            profile.role = this.normalizeRole(profile.role);
            const nowFormatted = this.formatStandardDateTime(new Date());
            const nowMs = Date.now();
            profile.lastLogin = nowFormatted;
            profile.lastSeen = nowMs;

            // Pastikan profil selalu tersinkron ke /users/{user.uid} & /active_sessions/{username} agar status Online & Terakhir Login tampil real-time
            if (window.db && user && user.uid) {
                const cleanUname = String(profile.username || identifier.split('@')[0] || '').toLowerCase().trim();
                const uidProfile = {
                    ...profile,
                    uid: user.uid,
                    id: user.uid,
                    lastLogin: nowFormatted,
                    lastSeen: nowMs
                };
                try {
                    await window.db.collection('users').doc(user.uid).set(uidProfile, { merge: true });
                } catch (_) { }
                if (cleanUname && cleanUname !== user.uid) {
                    try {
                        await window.db.collection('users').doc(cleanUname).set({
                            lastLogin: nowFormatted,
                            lastSeen: nowMs
                        }, { merge: true });
                    } catch (_) { }
                }
                if (cleanUname) {
                    try {
                        const sessKey = cleanUname.replace(/[\/.#$\[\]]/g, '_');
                        await window.db.collection('active_sessions').doc(sessKey).set({
                            username: cleanUname,
                            uid: user.uid,
                            fullname: profile.fullname || cleanUname,
                            role: profile.role,
                            isOnline: true,
                            lastLogin: nowFormatted,
                            lastSeen: nowMs,
                            userAgent: (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : ''
                        }, { merge: true });
                    } catch (_) { }
                }
            }

            this.setVerifiedAuthProfile({ ...profile, uid: user.uid });

            await this.logAuditEvent({
                waktu: nowFormatted,
                operator: profile.fullname || profile.username,
                shiftId: this.getActiveShiftId(),
                modul: "Autentikasi",
                kodeTugas: "-",
                aktivitas: `User Login Berhasil via Firebase Auth (${profile.username} - ${profile.role})`
            });

            return { user, profile };
        } catch (err) {
            console.warn('[AUTH LOGIN] Error:', err.code, '| email yang dicoba:', email, '| identifier:', identifier);
            // auth/wrong-password = email benar tapi password salah → langsung throw, bukan cek legacy
            if (err.code === 'auth/wrong-password' || err.code === 'auth/too-many-requests') {
                throw err;
            }
            // auth/user-not-found atau auth/invalid-credential = email tidak ditemukan di Auth
            // kemungkinan username → email resolve salah, ATAU akun legacy belum di-Auth
            if (err.code === 'auth/user-not-found' || err.code === 'auth/invalid-credential') {
                // Coba lagi: cari email dari Firestore langsung berdasarkan username
                const uname = identifier.includes('@') ? identifier.split('@')[0].toLowerCase() : identifier.toLowerCase();
                let retryEmail = null;
                if (window.db) {
                    try {
                        const snap = await window.db.collection('users').where('username', '==', uname).limit(1).get();
                        if (!snap.empty) {
                            const d = snap.docs[0].data();
                            retryEmail = d.email || d.emailPerusahaan;
                        }
                    } catch (_) { }
                }
                // Jika email ditemukan & berbeda dari yang sudah dicoba, retry login
                if (retryEmail && retryEmail.toLowerCase() !== email.toLowerCase()) {
                    console.log('[AUTH LOGIN] Retry dengan email dari Firestore:', retryEmail);
                    // Simpan ke cache agar lookup berikutnya langsung benar
                    try {
                        const cache = JSON.parse(localStorage.getItem('jnt_email_map') || '{}');
                        cache[uname] = retryEmail.toLowerCase();
                        localStorage.setItem('jnt_email_map', JSON.stringify(cache));
                    } catch (_) { }
                    const retryCred = await window.auth.signInWithEmailAndPassword(retryEmail.toLowerCase(), password);
                    const retryProfile = await this.getUserProfileByUid(retryCred.user.uid);
                    if (retryProfile) {
                        retryProfile.role = this.normalizeRole(retryProfile.role);
                        return { user: retryCred.user, profile: retryProfile };
                    }
                }
                // Cek apakah ini akun legacy (ada di Firestore tapi belum di Firebase Auth)
                const legacy = await this.getUserProfileByUsername(uname);
                if (legacy) {
                    const activationErr = new Error(`Akun "${uname}" terdaftar pada sistem lama, namun belum diaktifkan di Firebase Authentication.`);
                    activationErr.code = 'LEGACY_ACCOUNT_NEEDS_ACTIVATION';
                    activationErr.legacyUser = legacy;
                    activationErr.email = email;
                    throw activationErr;
                }
            }
            throw err;
        }
    },

    async createUserAccount(profileData, password) {
        if (!window.auth) throw new Error("Firebase Auth SDK belum aktif.");
        if (!profileData.email) throw new Error("Email wajib diisi!");
        if (!profileData.username) throw new Error("Username wajib diisi!");
        if (!password || password.length < 6) throw new Error("Password minimal 6 karakter.");

        let cred;
        let secondaryApp = null;
        try {
            if (typeof firebase !== 'undefined' && typeof firebase.initializeApp === 'function' && typeof firebaseConfig !== 'undefined') {
                const secondaryName = 'SecondaryCreateUserApp_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
                secondaryApp = firebase.initializeApp(firebaseConfig, secondaryName);
                const secondaryAuth = secondaryApp.auth();
                if (typeof useEmulator !== 'undefined' && useEmulator) {
                    try { secondaryAuth.useEmulator('http://127.0.0.1:9099'); } catch (_) { }
                }
                cred = await secondaryAuth.createUserWithEmailAndPassword(profileData.email, password);
                await secondaryAuth.signOut();
            } else {
                cred = await window.auth.createUserWithEmailAndPassword(profileData.email, password);
            }
        } catch (err) {
            console.warn("Secondary app auth creation failed, fallback to primary auth:", err);
            cred = await window.auth.createUserWithEmailAndPassword(profileData.email, password);
        } finally {
            if (secondaryApp) {
                try {
                    await secondaryApp.delete();
                } catch (_) { }
            }
        }

        const uid = cred.user.uid;
        const cleanUname = profileData.username.toLowerCase().trim();

        const normNewRole = this.normalizeRole(profileData.role);
        const resolvedVendorName = normNewRole === 'VENDOR'
            ? this.normalizeVendorName(profileData.vendorName || profileData.vendor || '')
            : '';
        const resolvedVendorShort = resolvedVendorName ? this.formatVendorShort(resolvedVendorName) : '';

        const newProfile = {
            uid: uid,
            id: uid,
            username: cleanUname,
            fullname: profileData.fullname || profileData.username,
            email: profileData.email.toLowerCase().trim(),
            emailPerusahaan: profileData.email.toLowerCase().trim(),
            phone: profileData.phone || '',
            role: normNewRole,
            tlc: profileData.tlc || 'Head Office',
            ...(resolvedVendorName ? { vendorName: resolvedVendorName, vendorShort: resolvedVendorShort } : {}),
            status: profileData.status || 'Aktif',
            createdAt: new Date().toISOString()
        };

        // Simpan dengan docId = username DAN docId = uid, serta lookup minimal email
        await this.saveDoc('users', cleanUname, newProfile, true);
        await this.saveDoc('users', uid, newProfile, true);
        if (window.db) {
            try {
                await window.db.collection('user_lookup').doc(cleanUname).set({ email: newProfile.email }, { merge: true });
            } catch (_) { }
        }

        // ── Simpan mapping username → email ke localStorage sebagai backup ──
        // Ini memastikan login dengan username tetap bisa resolve email yang benar
        // bahkan jika Firestore rules belum di-deploy atau koneksi lambat.
        try {
            const emailCache = JSON.parse(localStorage.getItem('jnt_email_map') || '{}');
            emailCache[cleanUname] = newProfile.email;
            localStorage.setItem('jnt_email_map', JSON.stringify(emailCache));
        } catch (_) { }

        await this.logAuditEvent({
            waktu: new Date().toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }),
            operator: sessionStorage.getItem('jnt_active_username') || "Admin",
            shiftId: this.getActiveShiftId(),
            modul: "User Management",
            kodeTugas: "-",
            aktivitas: `Pendaftaran User Baru via Firebase Auth: ${newProfile.username} (${newProfile.role})`
        });

        return newProfile;
    },

    async activateLegacyUser(usernameOrEmail, password) {
        // SECURITY: Nonaktifkan aktivasi mandiri tanpa verifikasi kredensial lama agar akun tidak bisa diambil alih pihak luar.
        throw new Error("Aktivasi akun mandiri dinonaktifkan demi keamanan. Hubungi Administrator untuk pembuatan atau reset akun resmi.");
    },

    async sendPasswordReset(identifier) {
        if (!window.auth) throw new Error("Firebase Auth SDK belum aktif.");
        const email = await this.resolveEmailFromIdentifier(identifier);
        await window.auth.sendPasswordResetEmail(email);

        await this.logAuditEvent({
            waktu: new Date().toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }),
            operator: sessionStorage.getItem('jnt_active_username') || "System",
            shiftId: this.getActiveShiftId(),
            modul: "User Management",
            kodeTugas: "-",
            aktivitas: `Kirim Tautan Reset Password Firebase Auth ke ${email}`
        });
        return email;
    },

    async logoutFirebaseAuth() {
        // Hapus kunci sesi aktif dari Firestore sebelum sign out
        if (typeof window.jntReleaseSessionLock === 'function') {
            try { await window.jntReleaseSessionLock(); } catch (_) { }
        }
        if (window.auth) {
            try {
                await window.auth.signOut();
            } catch (e) {
                console.warn("[AUTH LOGOUT]", e.message);
            }
        }
        sessionStorage.clear();
        if (typeof localStorage !== 'undefined' && typeof localStorage.removeItem === 'function') {
            localStorage.removeItem('jnt_auth_user');
        }
        console.log("[AUTH LOGOUT] Firebase Auth & Session cleared.");
    },

    async saveUserProfile(username, profileData) {
        if (!username) throw new Error("Username wajib diisi!");
        const shiftId = this.getActiveShiftId();
        const cleanUname = String(profileData.username || username).toLowerCase().trim();
        const docId = profileData.uid || cleanUname;
        const existing = await this.getDoc('users', docId) || await this.getUserProfileByUsername(cleanUname) || {};
        const mergedProfile = {
            ...existing,
            ...profileData,
            id: docId,
            uid: profileData.uid || existing.uid || docId,
            username: cleanUname,
            role: this.normalizeRole(profileData.role || existing.role),
            updatedAt: new Date().toISOString()
        };
        const updated = await this.saveDoc('users', docId, mergedProfile, true);
        // Sinkronkan juga antara docId = username dan docId = uid agar Firestore Rules (/users/$(request.auth.uid)) selalu konsisten
        if (mergedProfile.uid && mergedProfile.uid !== cleanUname) {
            try { await this.saveDoc('users', cleanUname, { ...mergedProfile, id: cleanUname }, true); } catch (_) { }
            if (docId !== mergedProfile.uid) {
                try { await this.saveDoc('users', mergedProfile.uid, { ...mergedProfile, id: mergedProfile.uid }, true); } catch (_) { }
            }
        }

        const emailVal = String(updated.email || updated.emailPerusahaan || '').toLowerCase().trim();
        if (window.db && cleanUname && emailVal && emailVal.includes('@')) {
            try {
                await window.db.collection('user_lookup').doc(cleanUname).set({ email: emailVal }, { merge: true });
            } catch (_) { }
        }

        await this.logAuditEvent({
            waktu: new Date().toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }),
            operator: sessionStorage.getItem('jnt_active_username') || "Admin",
            shiftId: shiftId,
            modul: "User Management",
            kodeTugas: "-",
            aktivitas: `Simpan/Update Profil User: ${username} (Role: ${updated.role})`
        });

        return updated;
    },

    async deleteUser(username, uid = '') {
        if (!username) return false;
        const shiftId = this.getActiveShiftId();
        const cleanUname = String(username).toLowerCase().trim();

        // Cari semua dokumen terkait user ini di localStore & Firestore (baik docId = username maupun docId = uid)
        const localUsers = this.getLocalStore('users') || [];
        const idsToDelete = new Set([cleanUname]);
        let deletedFullname = cleanUname;
        if (uid) idsToDelete.add(String(uid).trim());

        localUsers.forEach(u => {
            if (!u) return;
            const uName = String(u.username || '').toLowerCase().trim();
            const uId = String(u.id || '').trim();
            const uUid = String(u.uid || '').trim();
            if (uName === cleanUname || uId.toLowerCase() === cleanUname || (uid && (uId === uid || uUid === uid))) {
                if (u.fullname) deletedFullname = u.fullname;
                if (uId) idsToDelete.add(uId);
                if (uUid) idsToDelete.add(uUid);
            }
        });

        // 1. Bersihkan dari Local Store & Cached Subscription Data
        const remainingUsers = localUsers.filter(u => {
            if (!u) return false;
            const uName = String(u.username || '').toLowerCase().trim();
            const uId = String(u.id || '').trim();
            const uUid = String(u.uid || '').trim();
            return uName !== cleanUname && !idsToDelete.has(uId) && !idsToDelete.has(uUid);
        });
        this.saveLocalStore('users', remainingUsers);
        if (this._cachedSubData && Array.isArray(this._cachedSubData['users'])) {
            this._cachedSubData['users'] = this._cachedSubData['users'].filter(u => {
                if (!u) return false;
                const uName = String(u.username || '').toLowerCase().trim();
                const uId = String(u.id || '').trim();
                const uUid = String(u.uid || '').trim();
                return uName !== cleanUname && !idsToDelete.has(uId) && !idsToDelete.has(uUid);
            });
        }

        // 2. Hapus dari Cloud Firestore (/users, /user_lookup, /active_sessions)
        if (window.db) {
            for (const docId of idsToDelete) {
                if (!docId) continue;
                try {
                    await window.db.collection('users').doc(docId).delete();
                } catch (e) {
                    console.warn('[DELETE USER] Firestore delete doc notice:', docId, e.message);
                }
            }
            try {
                const qSnap = await window.db.collection('users').where('username', '==', cleanUname).get();
                for (const d of qSnap.docs) {
                    await d.ref.delete().catch(() => { });
                }
            } catch (_) { }
            try {
                await window.db.collection('user_lookup').doc(cleanUname).delete();
            } catch (_) { }
            try {
                const sessionKey = cleanUname.replace(/[\/.#$\[\]]/g, '_');
                await window.db.collection('active_sessions').doc(sessionKey).delete();
            } catch (_) { }
        }

        // 3. Bersihkan cache email_map & local_accounts di localStorage
        try {
            const emailCache = JSON.parse(localStorage.getItem('jnt_email_map') || '{}');
            if (emailCache[cleanUname]) {
                delete emailCache[cleanUname];
                localStorage.setItem('jnt_email_map', JSON.stringify(emailCache));
            }
        } catch (_) { }
        try {
            const localAcc = JSON.parse(localStorage.getItem('jnt_local_accounts') || '[]');
            if (Array.isArray(localAcc)) {
                const filteredAcc = localAcc.filter(a => a && String(a.username || '').toLowerCase().trim() !== cleanUname);
                localStorage.setItem('jnt_local_accounts', JSON.stringify(filteredAcc));
            }
        } catch (_) { }

        // 4. Sinkronkan Shift Aktif jika operator yang dihapus sedang tercatat di Shift Aktif
        try {
            const activeShift = this.getActiveShift();
            if (activeShift) {
                const realOps = this.getRealOperatorNames();
                const activeUser = sessionStorage.getItem('jnt_active_username') || realOps[0] || 'Farizs Hakim';
                const fallbackOp2 = realOps.find(n => n.toLowerCase() !== activeUser.toLowerCase()) || realOps[0] || activeUser;
                let shiftChanged = false;
                if (activeShift.operator1 && [cleanUname, deletedFullname.toLowerCase()].includes((activeShift.operator1.nama || '').toLowerCase().trim())) {
                    activeShift.operator1.nama = activeUser;
                    shiftChanged = true;
                }
                if (activeShift.operator2 && [cleanUname, deletedFullname.toLowerCase()].includes((activeShift.operator2.nama || '').toLowerCase().trim())) {
                    activeShift.operator2.nama = fallbackOp2;
                    shiftChanged = true;
                }
                if (shiftChanged) {
                    await this.saveActiveShift(activeShift);
                }
            }
        } catch (_) { }

        await this.logAuditEvent({
            waktu: new Date().toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }),
            operator: sessionStorage.getItem('jnt_active_username') || "Admin",
            shiftId: shiftId,
            modul: "User Management",
            kodeTugas: "-",
            aktivitas: `Hapus Akun Pengguna Permanen: ${deletedFullname} (${cleanUname})`
        });

        this.forceRefreshSub('users');
        window.dispatchEvent(new CustomEvent('jnt_data_updated', { detail: { collection: 'users', action: 'delete', id: cleanUname } }));
        return true;
    },

    // ----------------------------------------------------
    // 9. DATABASE BACKUP & ADMIN RESTORE ENGINE
    // ----------------------------------------------------
    async exportDatabaseSnapshot() {
        await this.loadHostingArchiveData().catch(() => { });
        const collections = ['incoming', 'sla_outbound', 'sla_return', 'sla_roundtrip', 'monitoring_4h', 'troubles', 'shifts', 'master_trips', 'master_fleets', 'master_vendors', 'master_drivers', 'master_reasons', 'users', 'audit_logs'];
        const backupData = {
            exportDate: new Date().toISOString(),
            version: "5.0.0",
            schemaVersion: "5.0.0",
            system: "J&T Express Transportation Monitoring System v5 (Hybrid Hosting + Firebase)",
            collections: {}
        };

        for (const colName of collections) {
            // Prioritaskan data gabungan Memory + Hosting Archive (0 extra Firestore Read!)
            let list = (this.getLocalStore(colName) || []).map(item => ({
                _docId: item.id || item.kodeTugas || item.shiftId || item.incidentId || item.code,
                ...item
            }));
            if (list.length === 0 && window.db && colName !== 'audit_logs') {
                try {
                    const snap = await window.db.collection(colName).get();
                    snap.forEach(doc => list.push({ _docId: doc.id, ...doc.data() }));
                } catch (e) {
                    console.warn(`Export Firestore warning for ${colName}:`, e.message);
                }
            }
            backupData.collections[colName] = list;
        }

        return backupData;
    },

    async restoreDatabaseFromJSON(jsonObj) {
        const normRole = this.getVerifiedRole();
        if (!['DEVELOPER', 'OWNER', 'ADMIN'].includes(normRole)) {
            throw new Error("Akses Ditolak: Hanya Developer, Owner, atau Administrator resmi yang dapat melakukan restore database!");
        }
        if (!jsonObj || typeof jsonObj !== 'object') {
            throw new Error("File backup tidak valid (harus objek JSON)!");
        }
        if (!jsonObj.schemaVersion && !jsonObj.version) {
            throw new Error("Skema backup tidak valid: atribut version / schemaVersion tidak ditemukan!");
        }
        if (!jsonObj.collections || typeof jsonObj.collections !== 'object') {
            throw new Error("Skema backup tidak valid: atribut collections tidak ditemukan!");
        }

        const validCollections = ['incoming', 'sla_outbound', 'sla_return', 'sla_roundtrip', 'monitoring_4h', 'troubles', 'shifts', 'master_trips', 'master_fleets', 'master_vendors', 'master_drivers', 'master_reasons', 'users', 'audit_logs'];
        const tripCols = new Set(['incoming', 'sla_outbound', 'sla_return', 'sla_roundtrip', 'monitoring_4h']);
        const sanitizePlainObj = (obj) => {
            const out = {};
            for (const k of Object.keys(obj || {})) {
                if (k === '__proto__' || k === 'constructor' || k === 'prototype' || k === '_docId') continue;
                out[k] = obj[k];
            }
            return out;
        };

        let restoredCount = 0;
        const batchOps = [];
        for (const colName of Object.keys(jsonObj.collections)) {
            if (!validCollections.includes(colName)) continue;
            const docsList = jsonObj.collections[colName];
            if (!Array.isArray(docsList)) continue;

            for (const item of docsList) {
                if (!item || typeof item !== 'object') continue;
                const rawId = item._docId || item.id || item.kodeTugas || item.shiftId || item.incidentId;
                const docId = rawId ? String(rawId).replace(/[\\/\.]{2,}|[\\/]/g, '_').trim() : '';
                const cleanItem = sanitizePlainObj(item);
                if (docId) {
                    cleanItem.id = docId;
                    if (tripCols.has(colName)) {
                        this._unmarkTripAsDeleted(docId);
                    }
                    batchOps.push({
                        type: 'set',
                        colName,
                        docId,
                        data: cleanItem,
                        merge: true
                    });
                    restoredCount++;
                }
            }
        }

        if (batchOps.length > 0) {
            await this.commitAtomicBatch(batchOps, 30000);
        }

        this.notifyDataMutated({ action: 'restore', colName: 'all' });

        await this.logAuditEvent({
            waktu: new Date().toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }),
            operator: sessionStorage.getItem('jnt_active_username') || "Admin",
            shiftId: this.getActiveShiftId(),
            modul: "Backup & Restore",
            kodeTugas: "-",
            aktivitas: `Restore Database Berhasil (${restoredCount} dokumen dipulihkan)`
        });

        return { success: true, restoredCount };
    },

    // ----------------------------------------------------
    // 9B. CONTROLLED LOCALSTORAGE -> FIRESTORE MIGRATION ENGINE
    // ----------------------------------------------------
    async getLocalStorageMigrationPreview() {
        const collections = ['incoming', 'sla_outbound', 'sla_return', 'sla_roundtrip', 'monitoring_4h', 'troubles', 'shifts', 'master_trips', 'master_fleets', 'master_vendors', 'master_drivers', 'master_reasons', 'users', 'audit_logs'];
        const preview = {
            totalLocalRecords: 0,
            collections: {},
            pendingSyncCount: this.getPendingSyncQueue().length,
            cloudConnected: !!window.db
        };

        for (const col of collections) {
            const localItems = this.getLocalStore(col) || [];
            preview.totalLocalRecords += localItems.length;
            preview.collections[col] = {
                localCount: localItems.length,
                pendingCount: localItems.filter(i => i.syncStatus === 'PENDING' || i._syncStatus === 'PENDING').length
            };
        }
        return preview;
    },

    async executeLocalStorageToFirestoreMigration(options = { dryRun: false }) {
        if (!window.db) {
            throw new Error("Koneksi Firestore Cloud belum terinisialisasi. Pastikan koneksi internet dan API key valid.");
        }

        const collections = ['master_trips', 'master_fleets', 'master_vendors', 'master_drivers', 'master_reasons', 'users', 'shifts', 'incoming', 'sla_outbound', 'sla_return', 'sla_roundtrip', 'monitoring_4h', 'troubles', 'audit_logs'];
        const report = {
            startedAt: new Date().toISOString(),
            migratedTotal: 0,
            failedTotal: 0,
            details: {}
        };

        for (const colName of collections) {
            const localList = this.getLocalStore(colName) || [];
            let colSuccess = 0;
            let colFailed = 0;

            for (const item of localList) {
                const docId = item.id || item.kodeTugas || item.incidentId || item.shiftId || item.code;
                if (!docId) continue;

                if (!options.dryRun) {
                    try {
                        const cleanItem = { ...item };
                        cleanItem.syncStatus = 'SYNCED';
                        cleanItem.syncedToCloud = true;
                        cleanItem._syncStatus = 'SYNCED';
                        cleanItem._migratedAt = new Date().toISOString();
                        delete cleanItem.syncError;

                        await window.db.collection(colName).doc(docId).set(cleanItem, { merge: true });
                        colSuccess++;
                    } catch (err) {
                        colFailed++;
                        console.warn(`[MIGRATION ERROR] ${colName}/${docId}: ${err.message}`);
                    }
                } else {
                    colSuccess++;
                }
            }

            report.migratedTotal += colSuccess;
            report.failedTotal += colFailed;
            report.details[colName] = { success: colSuccess, failed: colFailed, total: localList.length };
        }

        report.completedAt = new Date().toISOString();
        if (!options.dryRun) {
            await this.logAuditEvent({
                waktu: new Date().toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }),
                operator: sessionStorage.getItem('jnt_active_username') || "Admin",
                shiftId: this.getActiveShiftId(),
                modul: "Database Migration",
                kodeTugas: "-",
                aktivitas: `Migrasi LocalStorage ke Firestore Selesai (${report.migratedTotal} berhasil, ${report.failedTotal} gagal)`
            });
        }
        return report;
    },

    // ----------------------------------------------------
    // 10. REAL-TIME NOTIFICATION CENTER ENGINE (Trouble, Check-in Slot 4 Jam & Overdue SLA)
    // Tersinkronisasi 100% di seluruh halaman melalui shared snapshot + live listeners.
    // ----------------------------------------------------
    _NOTIF_SNAPSHOT_STORAGE_KEY: 'jnt_notif_alerts_snapshot_v1',

    _getNotifScopeId() {
        const scope = this.getActiveVendorScope ? this.getActiveVendorScope() : null;
        if (scope && scope.shortCode) return `VENDOR_${scope.shortCode}`;
        return 'GLOBAL';
    },

    _readNotifSnapshot() {
        try {
            if (typeof sessionStorage === 'undefined') return null;
            const raw = sessionStorage.getItem(this._NOTIF_SNAPSHOT_STORAGE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || parsed.scope !== this._getNotifScopeId()) return null;
            return parsed;
        } catch (_) {
            return null;
        }
    },

    _writeNotifSnapshot(snapshot) {
        try {
            if (typeof sessionStorage === 'undefined') return;
            sessionStorage.setItem(this._NOTIF_SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshot));
        } catch (_) { }
    },

    subscribeNotifications(callback) {
        const DEMO_TRIP_IDS = new Set([
            'DBGX2610020001', 'DBGX2610020002', 'DBGX2610020003',
            'DBGX2610020004', 'DBGX2610020005', 'DBGX2610020006',
            '4234234', 'DBDBDBDB'
        ]);

        const buildAlerts = (fromStorageSync = false) => {
            const now = new Date();
            const nowMs = now.getTime();
            const scopeId = this._getNotifScopeId();
            const vendorScope = this.getActiveVendorScope ? this.getActiveVendorScope() : null;
            const matchesScope = (item) => !vendorScope || !this.isItemMatchingVendorScope || this.isItemMatchingVendorScope(item, vendorScope);

            const cached = this._readNotifSnapshot() || {
                scope: scopeId,
                byCategory: { TROUBLE: [], CHECKIN_4H: [], SLA: [] },
                updatedAt: { TROUBLE: 0, CHECKIN_4H: 0, SLA: 0 }
            };
            const byCategory = {
                TROUBLE: Array.isArray(cached.byCategory?.TROUBLE) ? cached.byCategory.TROUBLE : [],
                CHECKIN_4H: Array.isArray(cached.byCategory?.CHECKIN_4H) ? cached.byCategory.CHECKIN_4H : [],
                SLA: Array.isArray(cached.byCategory?.SLA) ? cached.byCategory.SLA : []
            };
            const updatedAt = {
                TROUBLE: Number(cached.updatedAt?.TROUBLE) || 0,
                CHECKIN_4H: Number(cached.updatedAt?.CHECKIN_4H) || 0,
                SLA: Number(cached.updatedAt?.SLA) || 0
            };

            const currentClockSlot = this.getSlotForTime
                ? this.getSlotForTime(`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`)
                : '08:00';
            const allSlotKeys = this.getMonitoringSlotKeys ? this.getMonitoringSlotKeys() : ['00:00', '04:00', '08:00', '12:00', '16:00', '20:00'];

            let didMutateSnapshot = false;

            // 1. 🚨 INCIDENT TROUBLE & LAKA AKTIF (BELUM SELESAI)
            const hasTroublesMem = Boolean(this._cachedSubData && Array.isArray(this._cachedSubData['troubles']));
            const troubleList = this.getLocalStore('troubles') || [];
            if (hasTroublesMem || troubleList.length > 0) {
                const trbAlerts = [];
                troubleList.forEach(item => {
                    if (!item || DEMO_TRIP_IDS.has(item.kodeTugas) || !matchesScope(item)) return;
                    const st = String(item.status || '').toUpperCase();
                    if (st !== 'SUDAH SELESAI' && st !== 'SELESAI' && st !== 'RESOLVED' && st !== 'CLOSED') {
                        const isCritical = item.severity === 'CRITICAL' || item.severity === 'HIGH' || String(item.jenis || '').toLowerCase().includes('laka');
                        trbAlerts.push({
                            id: item.incidentId || item.id || `TRB-${item.kodeTugas}`,
                            category: 'TROUBLE',
                            level: isCritical ? 'critical' : 'warning',
                            type: 'CRITICAL_INCIDENT',
                            title: `${(item.jenis || 'Trouble').toUpperCase()} AKTIF (${item.severity || 'MEDIUM'})`,
                            message: `${item.platNomor || '-'} (${item.kodeTugas || '-'}) • ${item.kategoriTrouble || item.deskripsi || '-'} di ${item.lokasiKejadian || '-'}`,
                            timestamp: item.createdAt || now.toISOString(),
                            link: `trouble.html?kodeTugas=${encodeURIComponent(item.kodeTugas || '')}`
                        });
                    }
                });
                byCategory.TROUBLE = trbAlerts;
                updatedAt.TROUBLE = nowMs;
                didMutateSnapshot = true;
            }

            // 2. ⏱️ PERINGATAN ARMADA BELUM CHECK-IN SLOT 4 JAM SAAT INI
            const hasMonMem = Boolean(this._cachedSubData && Array.isArray(this._cachedSubData['monitoring_4h']));
            const monList = this.getLocalStore('monitoring_4h') || [];
            if (hasMonMem || monList.length > 0) {
                const monAlerts = [];
                const missingCheckinTrips = [];

                monList.forEach(m => {
                    if (!m || !matchesScope(m)) return;
                    const kode = m.kodeTugas || m.id;
                    if (!kode || DEMO_TRIP_IDS.has(kode)) return;

                    const stUpper = String(m.statusPerjalanan || m.status || '').toUpperCase();
                    const cleanArr = (m.jamSampaiAktual && !/^(kosong|belum|nihil|onroad|on\s*road|-|—|null|undefined|n\/a)$/i.test(String(m.jamSampaiAktual).trim()))
                        ? String(m.jamSampaiAktual).trim()
                        : '';
                    if (stUpper === 'COMPLETED' || stUpper === 'SUDAH SELESAI' || cleanArr) return;

                    let hasArrivalSlot = false;
                    if (m.slots && typeof m.slots === 'object') {
                        for (const sVal of Object.values(m.slots)) {
                            if (sVal && sVal.lokasi) {
                                const locUp = String(sVal.lokasi).toUpperCase().trim();
                                if (!locUp.startsWith('OUT') && (locUp === 'IN' || locUp.startsWith('IN ') || locUp.includes('SAMPAI') || sVal.jenisUpdate === 'Sampai')) {
                                    hasArrivalSlot = true;
                                    break;
                                }
                            }
                        }
                    }
                    if (hasArrivalSlot) return;

                    const minSlotIdx = this.getMinCheckinSlotIndex ? this.getMinCheckinSlotIndex(m) : 1;
                    let targetSlotIdx = this.getCheckinSlotIndexByTime ? this.getCheckinSlotIndexByTime(m.jamBerangkat, now) : null;
                    if (targetSlotIdx === null || targetSlotIdx < 0) {
                        targetSlotIdx = allSlotKeys.indexOf(currentClockSlot);
                    }
                    if (targetSlotIdx >= allSlotKeys.length) {
                        targetSlotIdx = allSlotKeys.length - 1;
                    }

                    if (targetSlotIdx >= minSlotIdx && targetSlotIdx >= 0) {
                        const targetSlotKey = allSlotKeys[targetSlotIdx] || currentClockSlot;
                        const slotObj = m.slots && m.slots[targetSlotKey];
                        const isSlotFilled = Boolean(slotObj && (slotObj.lokasi || slotObj.statusUpdate === 'SUDAH UPDATE'));
                        if (!isSlotFilled) {
                            missingCheckinTrips.push({
                                kodeTugas: kode,
                                platNomor: m.platNomor || '-',
                                rute: m.trip || m.namaRute || m.tlc || '-',
                                vendor: this.formatVendorShort ? this.formatVendorShort(m.vendor) : (m.vendor || '-'),
                                slotKey: targetSlotKey.replace(/^D\d+_/, ''),
                                rawSlotKey: targetSlotKey
                            });
                        }
                    }
                });

                if (missingCheckinTrips.length > 5) {
                    monAlerts.push({
                        id: `MON-4H-SUMMARY-${currentClockSlot}`,
                        category: 'CHECKIN_4H',
                        level: 'warning',
                        type: 'MISSING_CHECKIN_SUMMARY',
                        title: `${missingCheckinTrips.length} ARMADA BELUM CHECK-IN SLOT ${currentClockSlot}`,
                        message: `Terdapat ${missingCheckinTrips.length} armada sedang berjalan yang belum di-update posisinya pada slot ${currentClockSlot} WIB. Klik untuk update di Monitoring 4 Jam.`,
                        timestamp: now.toISOString(),
                        link: 'monitoring.html'
                    });
                }

                missingCheckinTrips.slice(0, 6).forEach(item => {
                    monAlerts.push({
                        id: `MON-4H-${item.kodeTugas}-${item.rawSlotKey}`,
                        category: 'CHECKIN_4H',
                        level: 'warning',
                        type: 'MISSING_CHECKIN_4H',
                        title: `BELUM CHECK-IN 4 JAM (SLOT ${item.slotKey})`,
                        message: `${item.platNomor} (${item.kodeTugas}) • Rute ${item.rute} [${item.vendor}] belum update posisi slot ${item.slotKey} WIB`,
                        timestamp: now.toISOString(),
                        link: `monitoring.html?kodeTugas=${encodeURIComponent(item.kodeTugas)}`
                    });
                });

                byCategory.CHECKIN_4H = monAlerts;
                updatedAt.CHECKIN_4H = nowMs;
                didMutateSnapshot = true;
            }

            // 3. ⏰ PERINGATAN SLA OVERDUE / HAMPIR HABIS PADA ARMADA BERANGKAT & BALIKAN
            const hasSlaOutMem = Boolean(this._cachedSubData && Array.isArray(this._cachedSubData['sla_outbound']));
            const hasSlaRetMem = Boolean(this._cachedSubData && Array.isArray(this._cachedSubData['sla_return']));
            const slaOutList = this.getLocalStore('sla_outbound') || [];
            const slaRetList = this.getLocalStore('sla_return') || [];
            if (hasSlaOutMem || hasSlaRetMem || slaOutList.length > 0 || slaRetList.length > 0) {
                const slaAlerts = [];
                const evalSlaState = (depStr, targetH) => {
                    if (!depStr || !(targetH > 0)) return null;
                    if (typeof window !== 'undefined' && window.SLACountdownEngine && typeof window.SLACountdownEngine.calculateSLAState === 'function') {
                        return window.SLACountdownEngine.calculateSLAState(depStr, targetH, '');
                    }
                    const depDt = this.parseStandardDate ? this.parseStandardDate(depStr) : new Date(depStr);
                    if (depDt && !isNaN(depDt.getTime())) {
                        const targetMs = depDt.getTime() + (targetH * 3600 * 1000);
                        const remainingMs = targetMs - nowMs;
                        return { isOverdue: remainingMs <= 0, remainingMs };
                    }
                    return null;
                };

                // 3a. Armada Berangkat (Outbound)
                slaOutList.forEach(s => {
                    if (!s || !matchesScope(s)) return;
                    const kode = s.kodeTugas || s.id;
                    if (!kode || DEMO_TRIP_IDS.has(kode)) return;
                    const cleanArr = (s.jamSampaiAktual && !/^(kosong|belum|nihil|onroad|on\s*road|-|—|null|undefined|n\/a)$/i.test(String(s.jamSampaiAktual).trim()))
                        ? String(s.jamSampaiAktual).trim()
                        : '';
                    if (cleanArr || s.statusSla === 'COMPLETED' || s.statusSla === 'ON TIME' || s.statusSla === 'LATE' || s.status === 'SUDAH SELESAI') return;

                    const targetH = this.resolveEffectiveTargetSLAHours ? this.resolveEffectiveTargetSLAHours(s) : (parseFloat(s.targetSLAHours) || 16);
                    const state = evalSlaState(s.jamBerangkat, targetH);
                    if (state && state.isOverdue) {
                        const targetFmt = this.formatHoursToHHMM ? this.formatHoursToHHMM(targetH) : `${targetH} Jam`;
                        slaAlerts.push({
                            id: `SLA-OVERDUE-${kode}`,
                            category: 'SLA',
                            level: 'critical',
                            type: 'SLA_OVERDUE',
                            title: `SLA MELEWATI TARGET (${targetFmt})`,
                            message: `${s.platNomor || '-'} (${kode}) • Rute ${s.trip || s.namaRute || '-'} belum konfirmasi tiba & sudah melewati batas SLA`,
                            timestamp: now.toISOString(),
                            link: `sla-vendor.html?kodeTugas=${encodeURIComponent(kode)}`
                        });
                    } else if (state && typeof state.remainingMs === 'number' && state.remainingMs > 0 && state.remainingMs <= 2 * 3600 * 1000) {
                        const remMin = Math.max(1, Math.round(state.remainingMs / 60000));
                        const targetFmt = this.formatHoursToHHMM ? this.formatHoursToHHMM(targetH) : `${targetH} Jam`;
                        slaAlerts.push({
                            id: `SLA-WARN-${kode}`,
                            category: 'SLA',
                            level: 'info',
                            type: 'SLA_NEAR_DEADLINE',
                            title: `SLA SISA ${remMin} MENIT`,
                            message: `${s.platNomor || '-'} (${kode}) • Rute ${s.trip || s.namaRute || '-'} mendekati batas target SLA (${targetFmt})`,
                            timestamp: now.toISOString(),
                            link: `sla-vendor.html?kodeTugas=${encodeURIComponent(kode)}`
                        });
                    }
                });

                // 3b. Armada Balikan (Return)
                slaRetList.forEach(r => {
                    if (!r || !matchesScope(r)) return;
                    const kode = r.kodeTugasBalikan || r.kodeBalikan || r.kodeTugas || r.id;
                    if (!kode || DEMO_TRIP_IDS.has(kode)) return;
                    const rawArr = r.jamSampaiJKT999 || r.jamSampaiAktual || '';
                    const cleanArr = (rawArr && !/^(kosong|belum|nihil|onroad|on\s*road|-|—|null|undefined|n\/a)$/i.test(String(rawArr).trim()))
                        ? String(rawArr).trim()
                        : '';
                    if (cleanArr || r.statusBalikan === 'SUDAH SELESAI' || r.statusPerjalanan === 'COMPLETED' || r.statusSla === 'COMPLETED' || r.statusSla === 'ON TIME' || r.statusSla === 'LATE') return;

                    const depStr = r.jamBerangkatGateway || r.jamBerangkat || '';
                    const targetH = this.resolveEffectiveReturnSLAHours ? this.resolveEffectiveReturnSLAHours(r) : (parseFloat(r.targetSLABalikanHours || r.targetSLAHours) || 16);
                    const state = evalSlaState(depStr, targetH);
                    if (state && state.isOverdue) {
                        const targetFmt = this.formatHoursToHHMM ? this.formatHoursToHHMM(targetH) : `${targetH} Jam`;
                        slaAlerts.push({
                            id: `SLA-RET-OVERDUE-${kode}`,
                            category: 'SLA',
                            level: 'critical',
                            type: 'SLA_OVERDUE',
                            title: `SLA BALIKAN MELEWATI TARGET (${targetFmt})`,
                            message: `${r.platNomor || '-'} (${kode}) • Rute ${r.trip || r.namaRute || 'Gateway → JKT999'} belum konfirmasi tiba JKT999 & sudah melewati batas SLA`,
                            timestamp: now.toISOString(),
                            link: `sla-vendor.html?tab=return&kodeTugas=${encodeURIComponent(kode)}`
                        });
                    } else if (state && typeof state.remainingMs === 'number' && state.remainingMs > 0 && state.remainingMs <= 2 * 3600 * 1000) {
                        const remMin = Math.max(1, Math.round(state.remainingMs / 60000));
                        const targetFmt = this.formatHoursToHHMM ? this.formatHoursToHHMM(targetH) : `${targetH} Jam`;
                        slaAlerts.push({
                            id: `SLA-RET-WARN-${kode}`,
                            category: 'SLA',
                            level: 'info',
                            type: 'SLA_NEAR_DEADLINE',
                            title: `SLA BALIKAN SISA ${remMin} MENIT`,
                            message: `${r.platNomor || '-'} (${kode}) • Rute ${r.trip || r.namaRute || 'Gateway → JKT999'} mendekati batas target SLA (${targetFmt})`,
                            timestamp: now.toISOString(),
                            link: `sla-vendor.html?tab=return&kodeTugas=${encodeURIComponent(kode)}`
                        });
                    }
                });

                byCategory.SLA = slaAlerts;
                updatedAt.SLA = nowMs;
                didMutateSnapshot = true;
            }

            if (didMutateSnapshot && !fromStorageSync) {
                this._writeNotifSnapshot({ scope: scopeId, byCategory, updatedAt });
            }

            const mergedAlerts = [
                ...byCategory.TROUBLE,
                ...byCategory.CHECKIN_4H,
                ...byCategory.SLA
            ];
            callback(mergedAlerts);
        };

        // Emit instan dari snapshot tersimpan (0ms, 0 Firestore Read, langsung sinkron di setiap menu!)
        buildAlerts(true);

        // ⚡ KUOTA OPTIMIZATION: JANGAN membuka listener onSnapshot ke monitoring_4h, sla_outbound, atau troubles
        // dari widget lonceng notifikasi! Data notifikasi diperbarui otomatis saat halaman operasional memuat koleksinya,
        // atau lewat 1x query ringan .get() khusus trouble aktif ONLY jika snapshot kosong / >5 menit belum pernah dicek.
        const TROUBLE_STALE_MS = 5 * 60 * 1000;
        const initSnap = this._readNotifSnapshot();
        const troubleStale = !initSnap || (Date.now() - (Number(initSnap.updatedAt?.TROUBLE) || 0)) > TROUBLE_STALE_MS;
        let troubleFetchTimer = null;
        if (troubleStale && window.db) {
            troubleFetchTimer = setTimeout(async () => {
                const alreadySubbed = Boolean(this._sharedListeners && this._sharedListeners['troubles']);
                if (alreadySubbed) return;
                try {
                    const vendorScope = this.getActiveVendorScope ? this.getActiveVendorScope() : null;
                    let q = window.db.collection('troubles');
                    if (vendorScope && vendorScope.fullName) {
                        q = q.where('vendor', '==', vendorScope.fullName);
                    }
                    const snap = await q.limit(50).get();
                    const docs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
                    this._cachedSubData = this._cachedSubData || {};
                    this._cachedSubData['troubles'] = docs;
                    buildAlerts(false);
                } catch (_) { }
            }, 1200);
        }

        const onDataUpdated = () => {
            buildAlerts(false);
        };
        const onStorageSync = (ev) => {
            if (ev && ev.key === this._NOTIF_SNAPSHOT_STORAGE_KEY) {
                buildAlerts(true);
            }
        };
        window.addEventListener('jnt_data_updated', onDataUpdated);
        window.addEventListener('jnt_notif_source_synced', onDataUpdated);
        window.addEventListener('jnt_route_sla_updated', onDataUpdated);
        window.addEventListener('storage', onStorageSync);

        // Evaluasi ulang lokal setiap 60 detik (0 Firestore Read!) jika pergantian jam memasuki slot 4 jam baru
        const slotTimer = setInterval(() => buildAlerts(false), 60000);

        return () => {
            if (troubleFetchTimer) clearTimeout(troubleFetchTimer);
            window.removeEventListener('jnt_data_updated', onDataUpdated);
            window.removeEventListener('jnt_notif_source_synced', onDataUpdated);
            window.removeEventListener('jnt_route_sla_updated', onDataUpdated);
            window.removeEventListener('storage', onStorageSync);
            clearInterval(slotTimer);
        };
    }
};

// Explicit Global Attachment to Window Object
window.JNTFirebaseService = JNTFirebaseService;
window.jntFormatDateTime = (val) => JNTFirebaseService.formatStandardDateTime(val);
window.jntParseDate = (val) => JNTFirebaseService.parseStandardDate(val);
window.jntFormatRuteAndTLC = (item) => JNTFirebaseService.formatRuteAndTLC(item);

// ============================================================================
// ⚡ PERSISTENT CROSS-PAGE BACKGROUND JOB QUEUE ENGINE (IndexedDB + Checkpointing)
// Menjamin proses Upload Excel & Hapus Armada (Bulk/Single) TETAP BERJALAN SAMPAI 100%
// walaupun user berpindah menu (Report -> SLA -> Monitoring -> Dashboard, dll) atau reload!
// ============================================================================
const JNTBackgroundJobs = (() => {
    const DB_NAME = 'jnt_bg_jobs_v1';
    const STORE_NAME = 'jobs';
    const LOCK_KEY = 'jnt_bg_job_runner_lock';
    const LOCK_TTL_MS = 6500;
    const HEARTBEAT_MS = 1500;
    const IMPORT_CHUNK_SIZE = 100; // 100 trip per checkpoint (COMPLETED -> 1x POST Hosting; ACTIVE -> auto-paced @10 trip Firestore)
    const DELETE_CHUNK_SIZE = 10; // 10 trip x <=6 ops = <=60 ops (selesai 1-3 detik, anti-timeout 25 detik!)
    const TAB_ID = `TAB-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    // ✅ ISOLASI PER-AKUN: Identifikasi pemilik job agar proses hapus/upload di Akun A
    // TIDAK PERNAH muncul atau diambil alih oleh Tab Akun B di browser yang sama!
    function _getCurrentOwnerKey() {
        try {
            if (typeof sessionStorage !== 'undefined') {
                const uid = String(sessionStorage.getItem('jnt_user_uid') || '').trim();
                if (uid) return `uid:${uid}`;
                const uname = String(sessionStorage.getItem('jnt_username_login') || '').toLowerCase().trim();
                if (uname) return `user:${uname}`;
            }
            if (typeof window !== 'undefined' && window.auth && window.auth.currentUser && !window.auth.currentUser.isAnonymous && window.auth.currentUser.uid) {
                return `uid:${window.auth.currentUser.uid}`;
            }
        } catch (_) { }
        return '';
    }

    function _getOwnerLockKey() {
        const owner = _getCurrentOwnerKey();
        return owner ? `${LOCK_KEY}_${owner}` : LOCK_KEY;
    }

    function _isOwnedByCurrentAccount(job) {
        if (!job) return false;
        const curOwner = _getCurrentOwnerKey();
        if (!curOwner) return false;
        if (job.ownerKey) return job.ownerKey === curOwner;
        // Fallback kompatibilitas untuk job legacy tanpa ownerKey: cocokkan nama operator
        try {
            const activeName = (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_active_username') : '') || '';
            if (activeName && job.operator) {
                return String(job.operator).toLowerCase().trim() === String(activeName).toLowerCase().trim();
            }
        } catch (_) { }
        return false;
    }

    const _memFallback = new Map();
    const _cancelledIds = new Set();
    let _dbPromise = null;
    let _isProcessing = false;
    let _heartbeatTimer = null;
    let _pollTimer = null;
    let _channel = null;

    try {
        if (typeof BroadcastChannel !== 'undefined') {
            _channel = new BroadcastChannel('jnt_bg_jobs_channel');
            _channel.onmessage = (ev) => {
                if (!ev || !ev.data) return;
                // Abaikan broadcast dari tab akun lain!
                const curOwner = _getCurrentOwnerKey();
                if (!curOwner || (ev.data.ownerKey && ev.data.ownerKey !== curOwner)) return;
                if (ev.data.type === 'cancel' && ev.data.jobId) {
                    _cancelledIds.add(ev.data.jobId);
                }
                if (ev.data.type === 'update') {
                    const filtered = Array.isArray(ev.data.jobs)
                        ? ev.data.jobs.filter(j => !j.ownerKey || j.ownerKey === curOwner)
                        : null;
                    _emitJobsChanged(filtered);
                }
                if (ev.data.type === 'kick') {
                    resumePendingJobs();
                }
            };
        }
    } catch (_) { }

    function _openDB() {
        if (_dbPromise) return _dbPromise;
        if (typeof indexedDB === 'undefined') {
            _dbPromise = Promise.resolve(null);
            return _dbPromise;
        }
        _dbPromise = new Promise((resolve) => {
            try {
                const req = indexedDB.open(DB_NAME, 1);
                req.onupgradeneeded = (e) => {
                    const db = e.target.result;
                    if (!db.objectStoreNames.contains(STORE_NAME)) {
                        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
                    }
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => resolve(null);
            } catch (_) {
                resolve(null);
            }
        });
        return _dbPromise;
    }

    async function _putJob(job) {
        const clone = { ...job, updatedAt: Date.now() };
        _memFallback.set(clone.id, clone);
        const db = await _openDB();
        if (!db) return clone;
        return new Promise((resolve) => {
            try {
                const tx = db.transaction(STORE_NAME, 'readwrite');
                tx.objectStore(STORE_NAME).put(clone);
                tx.oncomplete = () => resolve(clone);
                tx.onerror = () => resolve(clone);
            } catch (_) {
                resolve(clone);
            }
        });
    }

    async function _getJob(id) {
        const db = await _openDB();
        if (!db) return _memFallback.get(id) || null;
        return new Promise((resolve) => {
            try {
                const tx = db.transaction(STORE_NAME, 'readonly');
                const req = tx.objectStore(STORE_NAME).get(id);
                req.onsuccess = () => resolve(req.result || _memFallback.get(id) || null);
                req.onerror = () => resolve(_memFallback.get(id) || null);
            } catch (_) {
                resolve(_memFallback.get(id) || null);
            }
        });
    }

    async function _deleteJob(id) {
        _memFallback.delete(id);
        const db = await _openDB();
        if (!db) return;
        return new Promise((resolve) => {
            try {
                const tx = db.transaction(STORE_NAME, 'readwrite');
                tx.objectStore(STORE_NAME).delete(id);
                tx.oncomplete = () => resolve();
                tx.onerror = () => resolve();
            } catch (_) {
                resolve();
            }
        });
    }

    async function getAllJobs() {
        const db = await _openDB();
        const filterOwned = (list) => (Array.isArray(list) ? list : [])
            .filter(_isOwnedByCurrentAccount)
            .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        if (!db) {
            return filterOwned(Array.from(_memFallback.values()));
        }
        return new Promise((resolve) => {
            try {
                const tx = db.transaction(STORE_NAME, 'readonly');
                const req = tx.objectStore(STORE_NAME).getAll();
                req.onsuccess = () => {
                    resolve(filterOwned(req.result));
                };
                req.onerror = () => resolve(filterOwned(Array.from(_memFallback.values())));
            } catch (_) {
                resolve(filterOwned(Array.from(_memFallback.values())));
            }
        });
    }

    function _summarizeJob(job) {
        if (!job) return null;
        return {
            id: job.id,
            ownerKey: job.ownerKey || '',
            type: job.type,
            label: job.label,
            status: job.status,
            total: job.total || 0,
            processed: job.processed || 0,
            successCount: job.successCount || 0,
            errorCount: job.errorCount || 0,
            firestoreCount: job.firestoreCount || 0,
            hostingDirectCount: job.hostingDirectCount || 0,
            hostingFallbackCount: job.hostingFallbackCount || 0,
            remainingCount: Array.isArray(job.remainingItems) ? job.remainingItems.length : 0,
            failedCount: Array.isArray(job.failedItems) ? job.failedItems.length : 0,
            lastError: (job.errors && job.errors.length > 0) ? job.errors[job.errors.length - 1] : '',
            options: job.options || {},
            createdAt: job.createdAt,
            updatedAt: job.updatedAt,
            finishedAt: job.finishedAt || null
        };
    }

    function _emitJobsChanged(summaries = null) {
        const dispatch = (list) => {
            if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
                window.dispatchEvent(new CustomEvent('jnt_bg_jobs_updated', { detail: { jobs: list } }));
            }
        };
        if (Array.isArray(summaries)) {
            dispatch(summaries);
        } else {
            getAllJobs().then(jobs => dispatch(jobs.map(_summarizeJob))).catch(() => { });
        }
    }

    async function _broadcastState() {
        const jobs = await getAllJobs();
        const summaries = jobs.map(_summarizeJob);
        _emitJobsChanged(summaries);
        try {
            if (_channel) _channel.postMessage({ type: 'update', ownerKey: _getCurrentOwnerKey(), jobs: summaries });
        } catch (_) { }
        return summaries;
    }

    function _acquireRunnerLock() {
        if (typeof localStorage === 'undefined') return true;
        try {
            const lk = _getOwnerLockKey();
            const raw = localStorage.getItem(lk);
            const now = Date.now();
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.tabId && parsed.tabId !== TAB_ID && (now - (parsed.heartbeatAt || 0)) < LOCK_TTL_MS) {
                    return false; // Tab lain dengan akun yang sama sedang aktif menjalankan job
                }
            }
            localStorage.setItem(lk, JSON.stringify({ tabId: TAB_ID, heartbeatAt: now }));
            return true;
        } catch (_) {
            return true;
        }
    }

    function _refreshRunnerLock() {
        if (typeof localStorage === 'undefined') return;
        try {
            localStorage.setItem(_getOwnerLockKey(), JSON.stringify({ tabId: TAB_ID, heartbeatAt: Date.now() }));
        } catch (_) { }
    }

    function _releaseRunnerLock() {
        if (typeof localStorage === 'undefined') return;
        try {
            const lk = _getOwnerLockKey();
            const raw = localStorage.getItem(lk);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.tabId === TAB_ID) {
                    localStorage.removeItem(lk);
                }
            }
        } catch (_) { }
    }

    function _isLoginPage() {
        if (typeof window === 'undefined' || !window.location) return false;
        const p = String(window.location.pathname || '').toLowerCase();
        return p.endsWith('/index.html') || p === '/' || p === '';
    }

    async function _waitForFirebaseReady(timeoutMs = 8000) {
        if (typeof window === 'undefined' || !window.db) return false;
        if (!window.auth) return true;
        if (window.auth.currentUser && !window.auth.currentUser.isAnonymous) return true;

        return new Promise((resolve) => {
            let done = false;
            const finish = (ok) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                if (typeof unsub === 'function') {
                    try { unsub(); } catch (_) { }
                }
                resolve(ok);
            };
            const timer = setTimeout(() => {
                const u = window.auth && window.auth.currentUser;
                finish(Boolean(u && !u.isAnonymous));
            }, timeoutMs);
            const unsub = window.auth.onAuthStateChanged((u) => {
                if (u && !u.isAnonymous) finish(true);
            });
        });
    }

    async function _runJob(job) {
        const isImport = job.type === 'EXCEL_IMPORT';
        const chunkSize = isImport ? IMPORT_CHUNK_SIZE : DELETE_CHUNK_SIZE;

        while (Array.isArray(job.remainingItems) && job.remainingItems.length > 0) {
            // Cek status cancel (baik dari tab ini maupun tab lain via IndexedDB)
            const fresh = await _getJob(job.id);
            if (_cancelledIds.has(job.id) || (fresh && fresh.status === 'cancelled')) {
                job.status = 'cancelled';
                job.finishedAt = Date.now();
                await _putJob(job);
                await _broadcastState();
                return;
            }

            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                // Tunggu koneksi kembali online (jangan langsung gagalkan job)
                await _putJob(job);
                await _broadcastState();
                return;
            }

            _refreshRunnerLock();

            const chunk = job.remainingItems.slice(0, chunkSize);
            try {
                if (isImport) {
                    const res = await JNTFirebaseService.importTripsBatchFromExcel(
                        chunk,
                        { upsert: job.options?.upsert !== false },
                        null
                    );
                    job.successCount = (job.successCount || 0) + (res.successCount || 0);
                    job.errorCount = (job.errorCount || 0) + (res.errorCount || 0);
                    job.firestoreCount = (job.firestoreCount || 0) + (res.firestoreCount || 0);
                    job.hostingDirectCount = (job.hostingDirectCount || 0) + (res.hostingDirectCount || 0);
                    job.hostingFallbackCount = (job.hostingFallbackCount || 0) + (res.hostingFallbackCount || 0);
                    if (Array.isArray(res.errors) && res.errors.length > 0) {
                        job.errors = (job.errors || []).concat(res.errors).slice(-25);
                    }
                    if (Array.isArray(res.failedRows) && res.failedRows.length > 0) {
                        job.failedItems = (job.failedItems || []).concat(res.failedRows);
                    }
                } else {
                    const res = await JNTFirebaseService.deleteTripsBatchCascade(
                        chunk,
                        Boolean(job.options?.isReturn),
                        null,
                        { skipAuditLog: true }
                    );
                    job.successCount = (job.successCount || 0) + (res.deletedCount || 0);
                    job.errorCount = (job.errorCount || 0) + (res.errorCount || 0);
                    if (Array.isArray(res.errors) && res.errors.length > 0) {
                        job.errors = (job.errors || []).concat(res.errors).slice(-25);
                    }
                    if (Array.isArray(res.failedCodes) && res.failedCodes.length > 0) {
                        job.failedItems = (job.failedItems || []).concat(res.failedCodes);
                    }
                }
            } catch (chunkErr) {
                job.errorCount = (job.errorCount || 0) + chunk.length;
                job.errors = (job.errors || []).concat([chunkErr.message || String(chunkErr)]).slice(-25);
                job.failedItems = (job.failedItems || []).concat(chunk);
            }

            // Checkpoint segera setelah 1 chunk terkonfirmasi!
            job.remainingItems = job.remainingItems.slice(chunk.length);
            job.processed = Math.min(job.total, (job.processed || 0) + chunk.length);
            await _putJob(job);
            await _broadcastState();
        }

        // 100% seluruh item selesai diproses!
        job.processed = job.total;
        job.finishedAt = Date.now();
        if ((job.errorCount || 0) === 0 && (job.successCount || 0) > 0) {
            job.status = 'completed';
        } else if ((job.successCount || 0) > 0) {
            job.status = 'completed_with_errors';
        } else {
            job.status = 'failed';
        }
        await _putJob(job);

        // Catat 1 Audit Log terpusat ketika seluruh job 100% selesai
        if ((job.successCount || 0) > 0) {
            const operator = (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_active_username') : '') || job.operator || 'Operator';
            if (isImport) {
                JNTFirebaseService.logAuditEvent({
                    waktu: JNTFirebaseService.formatStandardDateTime(),
                    operator,
                    shiftId: JNTFirebaseService.getActiveShiftId(),
                    modul: 'Report & Excel',
                    kodeTugas: '-',
                    aktivitas: `Upload Excel SLA/4H (Background 100%): ${job.successCount} berhasil, ${job.errorCount || 0} gagal (${job.options?.fileName || 'Excel'})`
                }).catch(() => { });
            } else {
                const isRet = Boolean(job.options?.isReturn);
                const sample = (job.sampleCodes || []).join(', ');
                JNTFirebaseService.logAuditEvent({
                    waktu: JNTFirebaseService.formatStandardDateTime(),
                    operator,
                    shiftId: JNTFirebaseService.getActiveShiftId(),
                    modul: isRet ? 'SLA Balikan (Bulk Delete)' : 'Bulk Delete',
                    kodeTugas: job.total === 1 && job.sampleCodes?.[0] ? job.sampleCodes[0] : `${job.successCount} Kode Tugas`,
                    aktivitas: `[BULK DELETE 100%] Menghapus ${job.successCount} perjalanan${isRet ? ' balikan' : ''}${sample ? ': ' + sample : ''}`
                }).catch(() => { });
            }
        }

        // Beritahu semua UI & tampilkan toast selesai 100%
        await _broadcastState();
        if (isImport && (job.successCount || 0) > 0 && typeof JNTFirebaseService !== 'undefined' && typeof JNTFirebaseService._reemitSharedListenersForCols === 'function') {
            try {
                JNTFirebaseService._reemitSharedListenersForCols(['incoming', 'sla_outbound', 'monitoring_4h']);
            } catch (_) { }
        }
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('jnt_data_updated', { detail: { collection: 'sla_outbound', bgJobCompleted: job.id } }));
            window.dispatchEvent(new CustomEvent('jnt_bg_job_finished', { detail: { job: _summarizeJob(job) } }));
            if (typeof window.showToastNotification === 'function') {
                if (job.status === 'completed') {
                    let importSuccessMsg = `Seluruh ${job.successCount} data perjalanan telah terkonfirmasi tersimpan 100%!`;
                    if ((job.hostingFallbackCount || 0) > 0) {
                        importSuccessMsg = `Seluruh ${job.successCount} data tersimpan 100%! (${job.hostingFallbackCount} data diamankan ke Database Hosting cPanel karena kuota harian Firestore sedang penuh/lambat — tetap tampil di semua menu).`;
                    } else if ((job.hostingDirectCount || 0) > 0 && (job.firestoreCount || 0) > 0) {
                        importSuccessMsg = `Seluruh ${job.successCount} data tersimpan 100%! (${job.firestoreCount} aktif di Firestore + ${job.hostingDirectCount} riwayat selesai di Database Hosting cPanel, hemat kuota Firebase).`;
                    } else if ((job.hostingDirectCount || 0) > 0) {
                        importSuccessMsg = `Seluruh ${job.successCount} data selesai tersimpan 100% di Database Hosting cPanel (0 kuota write Firebase, tampil di semua menu).`;
                    }
                    window.showToastNotification(
                        isImport ? '🚀 UPLOAD EXCEL SELESAI 100%' : '🗑️ HAPUS ARMADA SELESAI 100%',
                        isImport
                            ? importSuccessMsg
                            : `Seluruh ${job.successCount} data perjalanan berhasil dihapus dari sistem.`,
                        'success',
                        7000
                    );
                } else if (job.status === 'completed_with_errors') {
                    window.showToastNotification(
                        isImport ? '⚠️ UPLOAD EXCEL SELESAI SEBAGIAN' : '⚠️ HAPUS ARMADA SELESAI SEBAGIAN',
                        `${job.successCount} berhasil, ${job.errorCount} gagal. Klik "Ulangi Gagal" pada panel progres.`,
                        'warning',
                        7000
                    );
                } else {
                    window.showToastNotification(
                        isImport ? '❌ UPLOAD EXCEL GAGAL' : '❌ HAPUS ARMADA GAGAL',
                        job.errors?.[0] || 'Proses gagal. Silakan cek koneksi atau klik "Ulangi Gagal".',
                        'error',
                        7000
                    );
                }
            }
        }
    }

    async function resumePendingJobs() {
        if (_isProcessing || _isLoginPage()) return;
        const allJobs = await getAllJobs();
        const runningJobs = allJobs.filter(j => j && j.status === 'running' && Array.isArray(j.remainingItems) && j.remainingItems.length > 0);
        if (runningJobs.length === 0) {
            // Tetap kirim state job selesai terbaru agar UI widget sinkron
            _emitJobsChanged(allJobs.map(_summarizeJob));
            return;
        }

        if (!_acquireRunnerLock()) {
            // Tab lain sedang menjalankan job — pantau saja agar jika tab tsb ditutup kita langsung ambil alih
            _emitJobsChanged(allJobs.map(_summarizeJob));
            if (!_pollTimer) {
                _pollTimer = setInterval(async () => {
                    const jobsNow = await getAllJobs();
                    const stillRunning = jobsNow.some(j => j && j.status === 'running' && j.remainingItems && j.remainingItems.length > 0);
                    if (!stillRunning) {
                        clearInterval(_pollTimer);
                        _pollTimer = null;
                        _emitJobsChanged(jobsNow.map(_summarizeJob));
                        return;
                    }
                    if (_acquireRunnerLock()) {
                        clearInterval(_pollTimer);
                        _pollTimer = null;
                        resumePendingJobs();
                    }
                }, 2500);
            }
            return;
        }

        _isProcessing = true;
        _heartbeatTimer = setInterval(_refreshRunnerLock, HEARTBEAT_MS);

        try {
            const ready = await _waitForFirebaseReady(8000);
            if (!ready) {
                return;
            }
            // Jalankan secara berurutan (FIFO: tertua dulu)
            while (true) {
                const jobsNow = await getAllJobs();
                const nextJob = jobsNow
                    .filter(j => j && j.status === 'running' && Array.isArray(j.remainingItems) && j.remainingItems.length > 0)
                    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))[0];
                if (!nextJob) break;
                await _runJob(nextJob);
                if (typeof navigator !== 'undefined' && navigator.onLine === false) break;
            }
        } finally {
            _isProcessing = false;
            if (_heartbeatTimer) {
                clearInterval(_heartbeatTimer);
                _heartbeatTimer = null;
            }
            _releaseRunnerLock();
        }
    }

    async function startExcelImportJob(rows = [], options = {}) {
        if (!Array.isArray(rows) || rows.length === 0) {
            throw new Error('Tidak ada data Excel untuk disinkronkan.');
        }
        // Bersihkan _rawRow agar hemat memori IndexedDB & 100% cloneable
        const cleanRows = rows.map(r => {
            if (!r || typeof r !== 'object') return r;
            const copy = { ...r };
            delete copy._rawRow;
            return copy;
        });

        const fileName = options.fileName || 'File Excel';
        const ownerKey = _getCurrentOwnerKey();
        const job = {
            id: `JOB-IMPORT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            ownerKey,
            type: 'EXCEL_IMPORT',
            label: `Upload Excel: ${fileName}`,
            status: 'running',
            total: cleanRows.length,
            processed: 0,
            successCount: 0,
            errorCount: 0,
            remainingItems: cleanRows,
            failedItems: [],
            errors: [],
            options: {
                upsert: options.upsert !== false,
                fileName
            },
            operator: (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_active_username') : '') || 'Operator',
            createdAt: Date.now(),
            updatedAt: Date.now(),
            finishedAt: null
        };

        await _putJob(job);
        await _broadcastState();
        try { if (_channel) _channel.postMessage({ type: 'kick', ownerKey }); } catch (_) { }
        resumePendingJobs();
        return _summarizeJob(job);
    }

    async function startBulkDeleteJob(kodeList = [], options = {}) {
        const cleanCodes = Array.from(new Set(
            (Array.isArray(kodeList) ? kodeList : [])
                .map(k => String(k || '').trim())
                .filter(Boolean)
        ));
        if (cleanCodes.length === 0) {
            throw new Error('Tidak ada Kode Tugas yang dipilih untuk dihapus.');
        }

        const isReturn = Boolean(options.isReturn);
        const label = options.label || (
            cleanCodes.length === 1
                ? `Hapus ${isReturn ? 'Balikan' : 'Armada'}: ${cleanCodes[0]}`
                : `Hapus Massal ${isReturn ? 'SLA Balikan' : 'Armada'} (${cleanCodes.length} data)`
        );

        const ownerKey = _getCurrentOwnerKey();
        const job = {
            id: `JOB-DELETE-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            ownerKey,
            type: 'BULK_DELETE',
            label,
            status: 'running',
            total: cleanCodes.length,
            processed: 0,
            successCount: 0,
            errorCount: 0,
            remainingItems: cleanCodes,
            failedItems: [],
            sampleCodes: cleanCodes.slice(0, 5),
            errors: [],
            options: { isReturn },
            operator: (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jnt_active_username') : '') || 'Supervisor',
            createdAt: Date.now(),
            updatedAt: Date.now(),
            finishedAt: null
        };

        await _putJob(job);
        await _broadcastState();
        try { if (_channel) _channel.postMessage({ type: 'kick', ownerKey }); } catch (_) { }
        resumePendingJobs();
        return _summarizeJob(job);
    }

    async function cancelJob(jobId) {
        if (!jobId) return;
        _cancelledIds.add(jobId);
        const job = await _getJob(jobId);
        if (job && job.status === 'running') {
            job.status = 'cancelled';
            job.finishedAt = Date.now();
            await _putJob(job);
        }
        try { if (_channel) _channel.postMessage({ type: 'cancel', ownerKey: _getCurrentOwnerKey(), jobId }); } catch (_) { }
        await _broadcastState();
    }

    async function retryFailedJob(jobId) {
        const job = await _getJob(jobId);
        if (!job || !Array.isArray(job.failedItems) || job.failedItems.length === 0) return null;
        const retryItems = job.failedItems.slice();
        job.remainingItems = retryItems;
        job.failedItems = [];
        job.errors = [];
        job.total = retryItems.length;
        job.processed = 0;
        job.successCount = 0;
        job.errorCount = 0;
        job.status = 'running';
        job.finishedAt = null;
        _cancelledIds.delete(job.id);
        await _putJob(job);
        await _broadcastState();
        resumePendingJobs();
        return _summarizeJob(job);
    }

    async function dismissJob(jobId) {
        if (!jobId) return;
        await _deleteJob(jobId);
        await _broadcastState();
    }

    async function getJobSummaries() {
        const jobs = await getAllJobs();
        // Bersihkan otomatis job selesai yang sudah berumur > 1 jam agar dock tidak penuh riwayat lama
        const now = Date.now();
        const activeList = [];
        for (const j of jobs) {
            if (j && j.status !== 'running' && j.finishedAt && (now - j.finishedAt) > 3600000) {
                _deleteJob(j.id).catch(() => { });
            } else if (j) {
                activeList.push(_summarizeJob(j));
            }
        }
        return activeList;
    }

    // Lepaskan runner lock secara sinkron saat pindah menu / tutup halaman agar halaman tujuan langsung melanjutkannya tanpa jeda!
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        const handleUnloadRelease = () => {
            _releaseRunnerLock();
        };
        window.addEventListener('pagehide', handleUnloadRelease);
        window.addEventListener('beforeunload', handleUnloadRelease);
        window.addEventListener('online', () => {
            resumePendingJobs();
        });
    }

    return {
        startExcelImportJob,
        startBulkDeleteJob,
        resumePendingJobs,
        cancelJob,
        retryFailedJob,
        dismissJob,
        getJobSummaries,
        _debugGetAllJobs: getAllJobs
    };
})();

window.JNTBackgroundJobs = JNTBackgroundJobs;

// Network State & Auto-Retry Listeners
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('online', () => {
        console.log('🌐 [NETWORK ONLINE] Connection restored. Retrying pending sync queue...');
        JNTFirebaseService.retrySyncPending();
        window.dispatchEvent(new CustomEvent('jnt_network_status_changed', { detail: { isOnline: true } }));
    });
    window.addEventListener('offline', () => {
        console.warn('⚠️ [NETWORK OFFLINE] Working in offline draft mode.');
        window.dispatchEvent(new CustomEvent('jnt_network_status_changed', { detail: { isOnline: false } }));
    });
}

// Initialize retry sync, global Route SLA master_trips live sync & resume pending Cross-Page Background Jobs on EVERY page load
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', () => {
        setTimeout(() => {
            JNTFirebaseService.retrySyncPending();
            if (window.JNTBackgroundJobs) {
                window.JNTBackgroundJobs.resumePendingJobs();
            }
            // ⚡ REAL-TIME 1-DOC SYNC: Langsung tangkap perubahan Estimasi SLA Rute dari komputer lain (< 1 detik, cuma 1 Read!)
            const pathname = (typeof window !== 'undefined' && window.location) ? String(window.location.pathname || '').toLowerCase() : '';
            const isLoginPg = pathname.endsWith('/index.html') || pathname === '/' || pathname === '';
            if (!isLoginPg && typeof JNTFirebaseService.subscribeRouteSLAOverridesRealtime === 'function') {
                JNTFirebaseService.subscribeRouteSLAOverridesRealtime();
            } else if (!isLoginPg && typeof JNTFirebaseService.syncRouteSLAOverridesFromCloud === 'function') {
                JNTFirebaseService.syncRouteSLAOverridesFromCloud(false);
            }
            if (!isLoginPg && typeof JNTFirebaseService.syncSystemGeneralSettingsFromCloud === 'function') {
                JNTFirebaseService.syncSystemGeneralSettingsFromCloud(false);
            }
        }, 250);
    });
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (ev) => {
        if (ev && ev.key === JNTFirebaseService._ROUTE_SLA_STORAGE_KEY) {
            window.dispatchEvent(new CustomEvent('jnt_route_sla_updated'));
            window.dispatchEvent(new CustomEvent('jnt_data_updated', { detail: { collection: 'master_trips' } }));
        }
        if (ev && ev.key === JNTFirebaseService._SYSTEM_GENERAL_SETTINGS_KEY) {
            window.dispatchEvent(new CustomEvent('jnt_system_general_settings_updated', { detail: JNTFirebaseService.getSystemGeneralSettings() }));
        }
    });
}
