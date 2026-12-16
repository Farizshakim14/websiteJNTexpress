/**
 * J&T Express TMS — Smart Auto-Fill Engine (Paste Anywhere + Screenshot OCR + Screen Capture Crop)
 * Otomatis membaca teks chat Lark/WA, teks Manifest Outgoing, maupun Screenshot (Mode Gelap & Terang)
 * lalu mengisi seluruh kolom Form Keberangkatan & Balikan sekaligus ketika user paste di kolom mana pun.
 */
(function (global) {
    'use strict';

    const MONTH_MAP = {
        JAN: 1, JANUARI: 1, JANUARY: 1,
        FEB: 2, FEBRUARI: 2, FEBRUARY: 2,
        MAR: 3, MARET: 3, MARCH: 3,
        APR: 4, APRIL: 4,
        MEI: 5, MAY: 5,
        JUN: 6, JUNI: 6, JUNE: 6,
        JUL: 7, JULI: 7, JULY: 7,
        AGU: 8, AGUSTUS: 8, AUG: 8, AUGUST: 8,
        SEP: 9, SEPT: 9, SEPTEMBER: 9,
        OKT: 10, OKTOBER: 10, OCT: 10, OCTOBER: 10,
        NOV: 11, NOVEMBER: 11,
        DES: 12, DESEMBER: 12, DEC: 12, DECEMBER: 12
    };

    const VENDOR_PATTERNS = [
        { key: 'SERYU', re: /SERYU|SERIKAT\s*HANTAR/i },
        { key: 'SOLUSI', re: /SOLUSI\s*TRANSPORTASI|SOLUSI\b/i },
        { key: 'APL', re: /ASIA\s*PASIFIK|\bAPL\b/i },
        { key: 'KLS', re: /KENCANA\s*LOGISTIK|\bKLS\b/i },
        { key: 'MTI', re: /MEDIA\s*TRANS|\bMTI\b/i },
        { key: 'CHIJUN', re: /CHIJUN/i },
        { key: 'JTS', re: /JET\s*TRANSPORT|\bJTS\b/i },
        { key: 'AB', re: /ANUGERAH\s*BERSATU|AB\s*CARGO|\bPT\.?\s*AB\b/i },
        { key: 'REYA', re: /REYA\s*BAHAGIA|\bREYA\b/i },
        { key: 'SDE', re: /SOLUSI\s*DUNIA|\bSDE\b/i },
        { key: 'PAL', re: /PESONA\s*ABADI|\bPAL\b/i },
        { key: 'LNP', re: /\bLNP\b/i },
        { key: 'FASTRANS', re: /FASTRANS/i }
    ];

    const CITY_ALIASES = {
        BDG: 'BDO', BANDUNG: 'BDO',
        SURABAYA: 'SUB', SBY: 'SUB',
        PEKANBARU: 'PKU',
        MEDAN: 'MES',
        PADANG: 'PDG',
        PALEMBANG: 'PLM',
        LAMPUNG: 'TKG',
        SEMARANG: 'SRG',
        SOLO: 'SOC', SURAKARTA: 'SOC',
        YOGYA: 'JOG', JOGJA: 'JOG', YOGYAKARTA: 'JOG',
        BENGKULU: 'BKS',
        JAMBI: 'DJB',
        LUBUKLINGGAU: 'LLG',
        PRABUMULIH: 'PMH',
        RANTAUPRAPAT: 'RPT',
        ACEH: 'BTJ',
        GRESIK: 'GSK',
        TANGERANG: 'TGR',
        DEPOK: 'DPK',
        BOGOR: 'BGR',
        BEKASI: 'BKI',
        CIKARANG: 'CKR',
        SERANG: 'SEG',
        SUKABUMI: 'SMI',
        TASIK: 'TSK', TSM: 'TSK', TASIKMALAYA: 'TSK',
        CIREBON: 'CRN', CBN: 'CRN',
        CIKAMPEK: 'CKP',
        PATI: 'PTI',
        PURWOKERTO: 'PWO', PWT: 'PWO',
        MADIUN: 'MDN',
        KEDIRI: 'KDR',
        MALANG: 'MLG',
        TEGAL: 'TGL',
        BALARAJA: 'BAL',
        DENPASAR: 'DPS', BALI: 'DPS',
        WARINGIN: 'WRG',
        JEMBER: 'JBR',
        MADURA: 'MDR',
        PROBOLINGGO: 'PRO',
        LAMONGAN: 'LMG',
        BANTEN: 'BTN',
        CIMAHI: 'CIM'
    };

    const SKIP_ORIGIN_TOKENS = new Set(['JKT', 'JKT999', 'JAKARTA', 'RAWABOKOR', 'CGK', 'GATEWAY', 'LINEHAUL', 'OUTGOING', 'MANIFEST', 'SHUTTLE', 'AGENT11']);

    const LABEL_ONLY_LINE_RE = /^(MANIFEST\s*OUTGOING|DATA\s*UNIT.*|DATA\s*MUAT.*|SKO|TANGGAL|TGL|JAM|JAM\s*STANDBY|JAM\s*CUTT?\s*OFF|JAM\s*BERANGKAT|NOPOL|PLAT|NO\.?\s*POL|TRANSPORTER|VENDOR|NO\.?\s*HP|NO\.?\s*TELP|TELEPON|JENIS\s*MOBIL|JENIS|TYPE|TIPE|UNIT|NO|TUJUAN|RUTE|TRIP|NO\.?\s*SEAL|SEAL|JUMLAH\s*AWB|TOTAL\s*AWB|AWB|KETERANGAN|KET|CATATAN|NO\.?\s*KODE\s*TUGAS|KODE\s*TUGAS|DRIVER\s*\d?|SUPIR\s*\d?|PENGEMUDI\s*\d?)\s*:?$/i;

    function cleanLineText(s) {
        return String(s || '')
            .replace(/[*_`~]/g, ' ')
            .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function normalizePhone(raw) {
        if (!raw) return '';
        let digits = String(raw).replace(/[^\d+]/g, '');
        if (digits.startsWith('+62')) digits = '0' + digits.slice(3);
        else if (digits.startsWith('62') && digits.length >= 10) digits = '0' + digits.slice(2);
        digits = digits.replace(/\D/g, '');
        if (!digits.startsWith('08') || digits.length < 9 || digits.length > 15) return '';
        // Format rapi: 0823-2731-3757
        if (digits.length >= 11) {
            return digits.slice(0, 4) + '-' + digits.slice(4, 8) + '-' + digits.slice(8);
        }
        return digits.slice(0, 4) + '-' + digits.slice(4);
    }

    function normalizePlate(prefix, num, suffix) {
        const p = String(prefix || '').toUpperCase().trim();
        const n = String(num || '').trim();
        const s = String(suffix || '').toUpperCase().trim();
        if (!p || !n || !s) return '';
        // Validasi kode wilayah plat Indonesia (1-2 huruf) & hindari false positive bulan/kode tugas
        const invalidPrefix = new Set(['JAN', 'FEB', 'MAR', 'APR', 'MEI', 'MAY', 'JUN', 'JUL', 'AGU', 'AUG', 'SEP', 'OKT', 'OCT', 'NOV', 'DES', 'DEC', 'NO', 'KM', 'RT', 'RW', 'HP', 'WA', 'ID', 'PT', 'CV', 'JL']);
        if (invalidPrefix.has(p) || invalidPrefix.has(s)) return '';
        if (n.length === 4 && Number(n) >= 2020 && Number(n) <= 2035 && s.length < 2) return '';
        return `${p} ${n} ${s}`;
    }

    function extractPlateFromText(str) {
        const cleaned = String(str || '').replace(/^[:\-\s]+/, '').trim();
        const m = cleaned.match(/\b([A-Z]{1,2})\s*(\d{1,4})\s*([A-Z]{1,3})\b/i);
        if (!m) return '';
        return normalizePlate(m[1], m[2], m[3]);
    }

    function detectFleetType(text) {
        const up = String(text || '').toUpperCase();
        if (/\b(G\s*MAX|GMAX|GRAN\s*MAX|BLIND\s*VAN|PICK\s*UP)\b/.test(up)) return 'G MAX';
        if (/\b(FUSO|WINGBOX|WING\s*BOX|TRONTON|KONTAINER|CONTAINER|BUILD\s*UP)\b/.test(up)) return 'FUSO';
        if (/\b(CDDL|CDD\s*LONG|CDD|ENGKEL|CDE|BOX|DOUBLE)\b/.test(up)) return 'CDD';
        return '';
    }

    function resolveTripFromCatalog(routeHintsText, fleetHint, catalogInput) {
        const catalog = Array.isArray(catalogInput) && catalogInput.length > 0
            ? catalogInput
            : (typeof JNTFirebaseService !== 'undefined' && typeof JNTFirebaseService.getEffectiveRouteSLACatalog === 'function'
                ? JNTFirebaseService.getEffectiveRouteSLACatalog()
                : []);

        const up = String(routeHintsText || '').toUpperCase();
        const fleet = fleetHint || detectFleetType(up) || 'FUSO';

        // 1. Cek kecocokan langsung "KODE ARMADA" seperti "SUB FUSO", "PKU FUSO", "BDO CDD"
        for (const entry of catalog) {
            if (!entry || !entry.code) continue;
            const escaped = entry.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            if (new RegExp(`\\b${escaped}\\b`, 'i').test(up)) {
                return entry.code;
            }
        }

        // 2. Ekstrak token kota tujuan (utamakan bagian setelah JKT- / JKT - / Rawabokor -)
        const candidateTokens = [];
        const routePairMatch = up.match(/(?:JKT999?|JAKARTA|RAWABOKOR)\s*[-–—>\/]+\s*([A-Z]{2,15})/i);
        if (routePairMatch && routePairMatch[1]) {
            candidateTokens.push(routePairMatch[1].trim());
        }
        const gatewayMatch = up.match(/\b([A-Z]{3})\s+GATEWAY\b/i);
        if (gatewayMatch && gatewayMatch[1]) {
            candidateTokens.push(gatewayMatch[1].trim());
        }

        const rawTokens = up.split(/[^A-Z0-9]+/).filter(Boolean);
        rawTokens.forEach(tok => {
            if (SKIP_ORIGIN_TOKENS.has(tok)) return;
            if (CITY_ALIASES[tok]) candidateTokens.push(CITY_ALIASES[tok]);
            else if (tok.length >= 3) candidateTokens.push(tok);
        });

        const normalizedCandidates = Array.from(new Set(
            candidateTokens.map(t => CITY_ALIASES[t] || t).filter(t => !SKIP_ORIGIN_TOKENS.has(t))
        ));

        for (const cand of normalizedCandidates) {
            const matches = catalog.filter(entry => {
                if (!entry || !entry.code) return false;
                const prefix = String(entry.code).split(' ')[0].toUpperCase();
                const tlc = String(entry.tlc || '').toUpperCase();
                return prefix === cand || tlc === cand || (tlc.length > 3 && cand.length > 3 && tlc.includes(cand));
            });
            if (matches.length > 0) {
                const exactFleet = matches.find(e => String(e.code).toUpperCase().endsWith(' ' + fleet));
                if (exactFleet) return exactFleet.code;
                const fusoFallback = matches.find(e => String(e.code).toUpperCase().endsWith(' FUSO'));
                return (fusoFallback || matches[0]).code;
            }
        }

        // Fallback jika katalog belum tersedia (misal unit test offline tanpa catalog)
        if (normalizedCandidates.length > 0 && normalizedCandidates[0].length === 3) {
            return `${normalizedCandidates[0]} ${fleet}`;
        }
        return '';
    }

    function parseDateParts(text) {
        const s = String(text || '').toUpperCase();
        // 1. DD-MM-YYYY atau DD/MM/YYYY
        let m = s.match(/\b(\d{1,2})[\-\/\.](\d{1,2})[\-\/\.](20\d{2})\b/);
        if (m) {
            const d = Number(m[1]), mo = Number(m[2]), y = Number(m[3]);
            if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) return { year: y, month: mo, day: d };
        }
        // 2. YYYY-MM-DD
        m = s.match(/\b(20\d{2})[\-\/](\d{1,2})[\-\/](\d{1,2})\b/);
        if (m) {
            const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
            if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) return { year: y, month: mo, day: d };
        }
        // 3. DD DEC 2026 / 16 Des 2026
        m = s.match(/\b(\d{1,2})\s+([A-Z]{3,9})\s+(20\d{2})\b/);
        if (m && MONTH_MAP[m[2]]) {
            const d = Number(m[1]), mo = MONTH_MAP[m[2]], y = Number(m[3]);
            if (d >= 1 && d <= 31) return { year: y, month: mo, day: d };
        }
        return null;
    }

    function parseTimeParts(text) {
        const m = String(text || '').match(/\b([01]?\d|2[0-3])[:\.]([0-5]\d)\b/);
        if (!m) return null;
        return { hour: Number(m[1]), minute: Number(m[2]) };
    }

    function cleanDriverName(raw) {
        let name = cleanLineText(raw)
            .replace(/^[:\-=\s]+/, '')
            .replace(/\b(no\.?\s*hp|no\.?\s*telp|hp|wa|telp)\b.*$/i, '')
            .replace(/(?:\+62|62|0)8[\d\-\s]{7,15}/g, '')
            .replace(/[()\[\]]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        if (!name || name.length < 2 || /^\d+$/.test(name)) return '';
        if (LABEL_ONLY_LINE_RE.test(name)) return '';
        return name;
    }

    function parseTripText(rawText, options = {}) {
        const text = String(rawText || '').replace(/\r\n/g, '\n').trim();
        const result = {
            vendorKey: '',
            kodeTugas: '',
            platNomor: '',
            trip: '',
            driver1: '',
            driverPhone: '',
            driver2: '',
            driver2Phone: '',
            dateObj: null,
            totalAwb: '',
            fleetType: '',
            matchedFields: []
        };
        if (!text) return result;

        const lines = text.split('\n').map(l => cleanLineText(l)).filter(Boolean);
        const fullUpper = text.toUpperCase();

        // 1. VENDOR DETECTION
        for (const vp of VENDOR_PATTERNS) {
            if (vp.re.test(text)) {
                result.vendorKey = vp.key;
                break;
            }
        }

        // 2. KODE TUGAS DETECTION (DBGX..., DKGX..., atau setelah label "Kode Tugas :")
        const labeledKode = text.match(/(?:NO\.?\s*)?KODE\s*TUGAS\s*[:=]\s*([A-Z0-9\-]{6,25})/i);
        if (labeledKode && labeledKode[1] && !/^(KETERANGAN|NOPOL|PLAT|DRIVER|TUJUAN)$/i.test(labeledKode[1])) {
            result.kodeTugas = labeledKode[1].toUpperCase().trim();
        }
        if (!result.kodeTugas) {
            const codeMatch = text.match(/\b(D[A-Z]{2,4}\d{8,14}[A-Z0-9\-]*)\b/i);
            if (codeMatch && codeMatch[1]) {
                result.kodeTugas = codeMatch[1].toUpperCase().trim();
            }
        }

        // 3. COLLECT PHONES, DRIVERS, PLATE, FLEET, ROUTE, DATE, TIME, AWB LINE BY LINE
        const drivers = [];
        const phones = [];
        const addPhone = (rawPh) => {
            const norm = normalizePhone(rawPh);
            if (norm && phones.length < 2) {
                phones.push(norm);
            }
        };
        const addDriver = (rawDrv) => {
            const clean = cleanDriverName(rawDrv);
            if (!clean) return;
            // Jika format gabungan "TEGUH-Bagas" atau "TEGUH / Bagas", pecah jadi Driver 1 & Driver 2
            const splitParts = clean.split(/\s*[\/&]\s*|\s*-\s*/).map(p => cleanDriverName(p)).filter(Boolean);
            if (splitParts.length >= 2 && drivers.length === 0) {
                splitParts.slice(0, 2).forEach(p => drivers.push(p));
            } else if (drivers.length < 2) {
                drivers.push(clean);
            }
        };

        let routeHintParts = [];
        let dateParts = null;
        let preferredTime = null; // Jam berangkat / cut off / trip time
        let fallbackTime = null;  // Jam standby / generic time

        lines.forEach((line, idx) => {
            const up = line.toUpperCase();

            // A. Cek nomor HP di baris ini
            const phoneMatches = line.match(/(?:\+62|62|0)[\s\-]*8[\d\-\s]{7,15}/g);
            if (phoneMatches) {
                phoneMatches.forEach(addPhone);
            }

            // B. Cek Nopol / Plat berlabel
            const nopolLabeled = line.match(/^(?:NO\.?\s*POL(?:ISI)?|NOPOL|PLAT(?:\s*NOMOR)?)\s*[:=\-]?\s*(.+)$/i);
            if (nopolLabeled && nopolLabeled[1] && !result.platNomor) {
                const pl = extractPlateFromText(nopolLabeled[1]);
                if (pl) result.platNomor = pl;
            }

            // C. Cek Type / Jenis Mobil / Unit berlabel
            const typeLabeled = line.match(/^(?:TYPE|TIPE|JENIS(?:\s*MOBIL|\s*ARMADA)?|UNIT)\s*[:=\-]?\s*(.+)$/i);
            if (typeLabeled && typeLabeled[1]) {
                const ft = detectFleetType(typeLabeled[1]);
                if (ft) result.fleetType = ft;
            }

            // D. Cek Trip / Tujuan / Rute berlabel
            const tripLabeled = line.match(/^(?:TRIP|TUJUAN|RUTE)\s*[:=\-]?\s*(.+)$/i);
            if (tripLabeled && tripLabeled[1]) {
                routeHintParts.push(tripLabeled[1]);
                const tInTrip = parseTimeParts(tripLabeled[1]);
                if (tInTrip && !preferredTime) preferredTime = tInTrip;
                const ftInTrip = detectFleetType(tripLabeled[1]);
                if (ftInTrip && !result.fleetType) result.fleetType = ftInTrip;
            } else if (/\bGATEWAY\b/i.test(line) || /\b(?:JKT999?|JAKARTA|RAWABOKOR)\s*[-–—>\/]+\s*[A-Z]{2,}/i.test(line)) {
                routeHintParts.push(line);
                const tInLine = parseTimeParts(line);
                if (tInLine && !preferredTime) preferredTime = tInLine;
            }

            // E. Cek Driver berlabel (Driver :, Driver 1 :, Driver 2 :, Supir :)
            const drv1Match = line.match(/^(?:DRIVER|SUPIR|PENGEMUDI)\s*1\s*[:=\-]\s*(.+)$/i);
            const drv2Match = line.match(/^(?:DRIVER|SUPIR|PENGEMUDI)\s*2\s*[:=\-]\s*(.+)$/i);
            const drvGeneric = line.match(/^(?:DRIVER|SUPIR|PENGEMUDI)\s*[:=\-]\s*(.+)$/i);
            if (drv1Match && drv1Match[1]) {
                const c = cleanDriverName(drv1Match[1]);
                if (c) drivers[0] = c;
            } else if (drv2Match && drv2Match[1]) {
                const c = cleanDriverName(drv2Match[1]);
                if (c) drivers[1] = c;
            } else if (drvGeneric && drvGeneric[1]) {
                addDriver(drvGeneric[1]);
            }

            // F. Cek Tanggal & Jam berlabel
            if (/^(?:TANGGAL|TGL|SKO)\b/i.test(line) || /^:\s*\d{1,2}[\-\/\.]\d{1,2}[\-\/\.]20\d{2}/.test(line)) {
                const dp = parseDateParts(line);
                if (dp && !dateParts) dateParts = dp;
            }
            if (/^JAM\s*(?:CUTT?\s*OFF|BERANGKAT|KELUAR)?\s*[:=]/i.test(line)) {
                const tp = parseTimeParts(line);
                if (tp) preferredTime = tp;
            } else if (/^JAM\s*STAND\s*BY\s*[:=]/i.test(line)) {
                const tp = parseTimeParts(line);
                if (tp && !fallbackTime) fallbackTime = tp;
            } else if (/^:\s*([01]?\d|2[0-3])[:\.]([0-5]\d)\s*$/.test(line)) {
                const tp = parseTimeParts(line);
                if (tp && !preferredTime) preferredTime = tp;
            }

            // G. Cek Total AWB berlabel
            const awbMatch = line.match(/(?:JUMLAH|TOTAL)?\s*AWB\s*[:=\-]?\s*(\d{1,7})\b/i);
            if (awbMatch && awbMatch[1] && !result.totalAwb) {
                result.totalAwb = awbMatch[1];
            }

            // H. Baris Manifest Outgoing dengan awalan titik dua (misal ": FUSO", ":D9428AC", ":TEGUH-Bagas")
            if (/^:\s*\S+/.test(line)) {
                const afterColon = line.replace(/^:\s*/, '').trim();
                const dp = parseDateParts(afterColon);
                const tp = /^([01]?\d|2[0-3])[:\.]([0-5]\d)$/.test(afterColon) ? parseTimeParts(afterColon) : null;
                const ft = detectFleetType(afterColon);
                const pl = (!dp && !tp && !phoneMatches) ? extractPlateFromText(afterColon) : '';
                if (dp) {
                    if (!dateParts) dateParts = dp;
                } else if (tp) {
                    if (!preferredTime) preferredTime = tp;
                } else if (phoneMatches) {
                    // sudah diproses di A
                } else if (ft && afterColon.split(/\s+/).length <= 3) {
                    if (!result.fleetType) result.fleetType = ft;
                } else if (pl && afterColon.replace(/\s+/g, '').length <= 10 && /\d/.test(afterColon)) {
                    if (!result.platNomor) result.platNomor = pl;
                } else if (/[A-Za-z]{2,}/.test(afterColon) && !/\d/.test(afterColon) && !LABEL_ONLY_LINE_RE.test(afterColon)) {
                    // Kemungkinan besar nama driver di Manifest Outgoing (misal ":TEGUH-Bagas")
                    if (drivers.length < 2) addDriver(afterColon);
                }
            }
        });

        // 4. Fallback scan seluruh teks jika plat / fleet / date belum ditemukan di baris berlabel
        if (!result.fleetType) {
            result.fleetType = detectFleetType(fullUpper);
        }
        if (!result.platNomor) {
            for (const line of lines) {
                if (result.kodeTugas && line.toUpperCase().includes(result.kodeTugas)) continue;
                if (parseDateParts(line)) continue;
                if (/AGENT\d+/i.test(line)) continue;
                const pl = extractPlateFromText(line);
                if (pl) {
                    result.platNomor = pl;
                    break;
                }
            }
        }
        if (!dateParts) {
            dateParts = parseDateParts(text);
        }

        // 5. Resolusi Trip Master resmi (misal "SUB FUSO", "PKU FUSO", "JBR CDD")
        const combinedRouteHints = routeHintParts.length > 0 ? routeHintParts.join(' | ') : text;
        result.trip = resolveTripFromCatalog(combinedRouteHints, result.fleetType, options.routeCatalog);

        // 6. Driver & HP
        result.driver1 = drivers[0] || '';
        result.driver2 = drivers[1] || '';
        result.driverPhone = phones[0] || '';
        result.driver2Phone = phones[1] || '';

        // 7. Susun Date object jika ada tanggal atau jam yang dikenali
        const chosenTime = preferredTime || fallbackTime;
        if (dateParts || chosenTime) {
            const now = options.now instanceof Date ? options.now : new Date();
            const y = dateParts ? dateParts.year : now.getFullYear();
            const mo = dateParts ? (dateParts.month - 1) : now.getMonth();
            const d = dateParts ? dateParts.day : now.getDate();
            const h = chosenTime ? chosenTime.hour : now.getHours();
            const mi = chosenTime ? chosenTime.minute : now.getMinutes();
            result.dateObj = new Date(y, mo, d, h, mi, 0);
        }

        // Kumpulkan ringkasan field yang berhasil dikenali
        if (result.vendorKey) result.matchedFields.push('Vendor (' + result.vendorKey + ')');
        if (result.kodeTugas) result.matchedFields.push('Kode Tugas');
        if (result.platNomor) result.matchedFields.push('Plat (' + result.platNomor + ')');
        if (result.trip) result.matchedFields.push('Trip (' + result.trip + ')');
        if (result.driver1) result.matchedFields.push('Driver 1');
        if (result.driverPhone) result.matchedFields.push('HP 1');
        if (result.driver2) result.matchedFields.push('Driver 2');
        if (result.driver2Phone) result.matchedFields.push('HP 2');
        if (result.dateObj) result.matchedFields.push('Jam Berangkat');
        if (result.totalAwb) result.matchedFields.push('Total AWB');

        return result;
    }

    /**
     * Menentukan apakah teks yang di-paste merupakan blok chat/manifest terstruktur
     * (bukan paste 1 nilai biasa seperti 1 plat atau 1 kode tugas saja).
     */
    function shouldAutoFillFromPaste(rawText, parsedOverride) {
        const text = String(rawText || '').trim();
        if (!text) return false;
        const parsed = parsedOverride || parseTripText(text);
        const coreCount = [
            parsed.kodeTugas,
            parsed.platNomor,
            parsed.trip,
            parsed.driver1,
            parsed.driverPhone,
            parsed.vendorKey,
            parsed.dateObj ? '1' : ''
        ].filter(Boolean).length;

        if (coreCount >= 2) return true;
        const lineCount = text.split(/\r?\n/).filter(l => l.trim()).length;
        if (lineCount >= 3 && coreCount >= 1) return true;
        return false;
    }

    // ── BIND PASTE-ANYWHERE TO A MODAL FORM (TEKS CHAT LARK/WA & MANIFEST OUTGOING -> AUTO-ISI < 0,1 DETIK) ──
    function attachSmartAutoFillToModal(config) {
        const modal = document.getElementById(config.modalId);
        if (!modal || modal._jntSmartAutoFillBound) return;
        modal._jntSmartAutoFillBound = true;

        const flashField = (el) => {
            if (!el) return;
            const prevBorder = el.style.borderColor;
            const prevShadow = el.style.boxShadow;
            el.style.borderColor = '#10B981';
            el.style.boxShadow = '0 0 0 3px rgba(16, 185, 129, 0.25)';
            setTimeout(() => {
                el.style.borderColor = prevBorder;
                el.style.boxShadow = prevShadow;
            }, 1400);
        };

        const applyParsedToForm = (parsed) => {
            if (!parsed || parsed.matchedFields.length === 0) return false;

            const setVal = (id, val) => {
                if (!id || !val) return;
                const el = document.getElementById(id);
                if (!el) return;
                el.value = val;
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
                flashField(el);
            };

            // 1. Update Vendor otomatis jika user BUKAN role VENDOR (role VENDOR tetap terkunci ke vendornya sendiri)
            if (parsed.vendorKey && typeof config.onVendorDetected === 'function') {
                config.onVendorDetected(parsed.vendorKey);
            }

            // 2. Isi seluruh kolom form yang cocok
            setVal(config.fields.kodeTugas, parsed.kodeTugas);
            setVal(config.fields.platNomor, parsed.platNomor);
            setVal(config.fields.trip, parsed.trip);
            setVal(config.fields.driver1, parsed.driver1);
            setVal(config.fields.driverPhone, parsed.driverPhone);
            setVal(config.fields.driver2, parsed.driver2);
            setVal(config.fields.driver2Phone, parsed.driver2Phone);
            setVal(config.fields.totalAwb, parsed.totalAwb);

            if (parsed.dateObj && typeof config.onDateDetected === 'function') {
                config.onDateDetected(parsed.dateObj);
                flashField(document.getElementById(config.fields.tanggal));
            }

            if (typeof global.showToastNotification === 'function') {
                global.showToastNotification(
                    '⚡ Auto-Isi Berhasil',
                    'Terisi otomatis: ' + parsed.matchedFields.join(', '),
                    'success',
                    4500
                );
            }
            return true;
        };

        // PASTE TEKS DI KOLOM MANA PUN DI DALAM MODAL
        modal.addEventListener('paste', (e) => {
            const cd = e.clipboardData || global.clipboardData;
            if (!cd) return;
            const rawText = cd.getData('text/plain') || '';
            if (!rawText.trim()) return;
            const parsed = parseTripText(rawText);
            if (shouldAutoFillFromPaste(rawText, parsed)) {
                e.preventDefault();
                applyParsedToForm(parsed);
            }
        });
    }

    global.JNTSmartAutoFill = {
        parseTripText,
        shouldAutoFillFromPaste,
        attachSmartAutoFillToModal
    };
})(typeof window !== 'undefined' ? window : globalThis);
