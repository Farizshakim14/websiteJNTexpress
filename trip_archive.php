<?php
/**
 * J&T Express - Transportation Monitoring System
 * Endpoint Arsip & Cache Data Ritase Selesai (COMPLETED) & Import Excel Massal di Hosting cPanel
 * Menghemat hingga 85-95% Reads & Writes Firebase Firestore sambil menjaga 100% riwayat trip tetap tampil di sistem.
 */

require_once __DIR__ . '/_auth_helper.php';
jnt_apply_cors_headers('GET, POST, OPTIONS');

// Wajib autentikasi akun Firebase Auth resmi yang aktif (dengan cache token lokal 30 menit)
jnt_require_firebase_auth();

$logsDir = __DIR__ . '/logs/';
if (!is_dir($logsDir)) {
    @mkdir($logsDir, 0755, true);
}
jnt_ensure_htaccess_block($logsDir, true);

$archiveFile = $logsDir . 'trip_archive.json';

function jnt_default_archive_store() {
    return [
        'updatedAt' => gmdate('c'),
        'incoming' => [],
        'sla_outbound' => [],
        'monitoring_4h' => [],
        'sla_return' => [],
        'sla_roundtrip' => []
    ];
}

function jnt_read_archive_store($filePath) {
    if (!file_exists($filePath)) {
        return jnt_default_archive_store();
    }
    $content = @file_get_contents($filePath);
    if (!$content) {
        return jnt_default_archive_store();
    }
    $decoded = json_decode($content, true);
    if (!is_array($decoded)) {
        return jnt_default_archive_store();
    }
    $def = jnt_default_archive_store();
    foreach (['incoming', 'sla_outbound', 'monitoring_4h', 'sla_return', 'sla_roundtrip'] as $col) {
        if (isset($decoded[$col]) && is_array($decoded[$col])) {
            $def[$col] = $decoded[$col];
        }
    }
    if (!empty($decoded['updatedAt'])) {
        $def['updatedAt'] = $decoded['updatedAt'];
    }
    return $def;
}

function jnt_resolve_trip_doc_key($col, $doc, $fallbackKode = '') {
    if ($col === 'sla_return') {
        $k = trim((string)($doc['kodeTugasAsal'] ?? $doc['kodeAsal'] ?? $doc['id'] ?? $doc['kodeTugasBalikan'] ?? $doc['kodeTugas'] ?? $fallbackKode));
        return $k !== '' ? $k : $fallbackKode;
    }
    $k = trim((string)($doc['kodeTugas'] ?? $doc['id'] ?? $fallbackKode));
    return $k !== '' ? $k : $fallbackKode;
}

function jnt_compact_trip_doc($col, $doc) {
    if (!is_array($doc)) return $doc;
    // Buang 42 slot null kosong pada monitoring_4h agar ukuran file & transfer turun ~65%!
    if ($col === 'monitoring_4h' && isset($doc['slots']) && is_array($doc['slots'])) {
        $compactSlots = [];
        foreach ($doc['slots'] as $sk => $sv) {
            if ($sv !== null && $sv !== '' && (!is_array($sv) || !empty($sv['lokasi']))) {
                $compactSlots[$sk] = $sv;
            }
        }
        $doc['slots'] = $compactSlots;
    }
    return $doc;
}

// 1. GET: Ambil riwayat trip dari hosting (mendukung ?cols=sla_outbound,sla_return + ETag 304 + GZIP!)
if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $allCols = ['incoming', 'sla_outbound', 'monitoring_4h', 'sla_return', 'sla_roundtrip'];
    $colsParam = trim((string)($_GET['cols'] ?? ''));
    $requestedCols = $allCols;
    if ($colsParam !== '') {
        $parts = array_map('trim', explode(',', $colsParam));
        $valid = array_values(array_intersect($allCols, $parts));
        if (!empty($valid)) {
            $requestedCols = $valid;
        }
    }
    sort($requestedCols);
    $colsKey = implode(',', $requestedCols);

    // 304 Not Modified: jika arsip belum berubah sejak terakhir kali, 0 byte transfer & 0ms json_decode!
    jnt_handle_file_etag($archiveFile, $colsKey);
    jnt_enable_gzip_output();

    $store = jnt_read_archive_store($archiveFile);
    $resp = [
        'success' => true,
        'updatedAt' => $store['updatedAt'],
        'requestedCols' => $requestedCols,
        'counts' => []
    ];
    foreach ($requestedCols as $col) {
        $items = array_values($store[$col]);
        if ($col === 'monitoring_4h') {
            foreach ($items as $idx => $it) {
                $items[$idx] = jnt_compact_trip_doc('monitoring_4h', $it);
            }
        }
        $resp['counts'][$col] = count($items);
        $resp[$col] = $items;
    }

    echo json_encode($resp, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

// 2. POST: Simpan / Update (Single atau Batch Excel) atau Hapus Trip dari Arsip Hosting
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $rawInput = file_get_contents('php://input');
    $payload = json_decode($rawInput, true);

    if (!$payload || !is_array($payload)) {
        http_response_code(400);
        echo json_encode(['success' => false, 'message' => 'Payload JSON tidak valid']);
        exit;
    }

    $action = $payload['action'] ?? 'upsert_batch';
    $collections = ['incoming', 'sla_outbound', 'monitoring_4h', 'sla_return', 'sla_roundtrip'];
    $savedCount = 0;
    $deletedCount = 0;

    $fp = fopen($archiveFile, 'c+');
    if (!$fp) {
        http_response_code(500);
        echo json_encode(['success' => false, 'message' => 'Gagal membuka file arsip di hosting']);
        exit;
    }

    if (flock($fp, LOCK_EX)) {
        $fileSize = filesize($archiveFile);
        $store = jnt_default_archive_store();
        if ($fileSize > 0) {
            $raw = fread($fp, $fileSize);
            $dec = json_decode($raw, true);
            if (is_array($dec)) {
                foreach ($collections as $col) {
                    if (isset($dec[$col]) && is_array($dec[$col])) {
                        $store[$col] = $dec[$col];
                    }
                }
            }
        }

        if ($action === 'delete_batch') {
            $isReturnOnly = !empty($payload['isReturn']);
            $targetCols = $isReturnOnly ? ['sla_return', 'sla_roundtrip', 'monitoring_4h'] : $collections;
            $targetSet = [];
            $returnOnlyMonSet = [];
            if (isset($payload['pairs']) && is_array($payload['pairs'])) {
                foreach ($payload['pairs'] as $pair) {
                    if (is_array($pair)) {
                        $asalC = trim((string)($pair[0] ?? ''));
                        $balikC = trim((string)($pair[1] ?? ''));
                        if ($isReturnOnly) {
                            if ($asalC !== '') $targetSet[$asalC] = true;
                            if ($balikC !== '') {
                                $targetSet[$balikC] = true;
                                $returnOnlyMonSet[$balikC] = true;
                            }
                        } else {
                            foreach ($pair as $codeItem) {
                                $c = trim((string)$codeItem);
                                if ($c !== '') {
                                    $targetSet[$c] = true;
                                    $targetSet[$c . '-RET'] = true;
                                }
                            }
                        }
                    } else {
                        $c = trim((string)$pair);
                        if ($c !== '') {
                            $targetSet[$c] = true;
                            if ($isReturnOnly) $returnOnlyMonSet[$c] = true;
                            else $targetSet[$c . '-RET'] = true;
                        }
                    }
                }
            }
            if (isset($payload['codes']) && is_array($payload['codes'])) {
                foreach ($payload['codes'] as $codeItem) {
                    $c = trim((string)$codeItem);
                    if ($c !== '') {
                        $targetSet[$c] = true;
                        if ($isReturnOnly) $returnOnlyMonSet[$c] = true;
                        else $targetSet[$c . '-RET'] = true;
                    }
                }
            }
            if (!empty($targetSet)) {
                foreach ($targetCols as $col) {
                    $activeSet = ($isReturnOnly && $col === 'monitoring_4h') ? $returnOnlyMonSet : $targetSet;
                    if (empty($activeSet)) continue;
                    foreach ($store[$col] as $docKey => $docVal) {
                        $kStr = trim((string)$docKey);
                        $k1 = is_array($docVal) ? trim((string)($docVal['kodeTugas'] ?? '')) : '';
                        $k2 = is_array($docVal) ? trim((string)($docVal['kodeTugasBalikan'] ?? '')) : '';
                        $kAsal = is_array($docVal) ? trim((string)($docVal['kodeTugasAsal'] ?? '')) : '';
                        $kId = is_array($docVal) ? trim((string)($docVal['id'] ?? '')) : '';
                        if (isset($activeSet[$kStr])
                            || ($k1 !== '' && isset($activeSet[$k1]))
                            || ($k2 !== '' && isset($activeSet[$k2]))
                            || (!$isReturnOnly && $kAsal !== '' && isset($activeSet[$kAsal]))
                            || ($isReturnOnly && $col !== 'monitoring_4h' && $kAsal !== '' && isset($activeSet[$kAsal]))
                            || ($kId !== '' && isset($activeSet[$kId]))) {
                            unset($store[$col][$docKey]);
                            $deletedCount++;
                        }
                    }
                }
            }
        } elseif ($action === 'delete_trip') {
            $kode = trim((string)($payload['kodeTugas'] ?? ''));
            $kodeBalikan = trim((string)($payload['kodeTugasBalikan'] ?? ($kode . '-RET')));
            if ($kode !== '') {
                $targetSet = [$kode => true, ($kode . '-RET') => true];
                if ($kodeBalikan !== '') $targetSet[$kodeBalikan] = true;
                foreach ($collections as $col) {
                    foreach ($store[$col] as $docKey => $docVal) {
                        $kStr = trim((string)$docKey);
                        $k1 = is_array($docVal) ? trim((string)($docVal['kodeTugas'] ?? '')) : '';
                        $k2 = is_array($docVal) ? trim((string)($docVal['kodeTugasBalikan'] ?? '')) : '';
                        $kAsal = is_array($docVal) ? trim((string)($docVal['kodeTugasAsal'] ?? '')) : '';
                        $kId = is_array($docVal) ? trim((string)($docVal['id'] ?? '')) : '';
                        if (isset($targetSet[$kStr])
                            || ($k1 !== '' && isset($targetSet[$k1]))
                            || ($k2 !== '' && isset($targetSet[$k2]))
                            || ($kAsal !== '' && isset($targetSet[$kAsal]))
                            || ($kId !== '' && isset($targetSet[$kId]))) {
                            unset($store[$col][$docKey]);
                            $deletedCount++;
                        }
                    }
                }
            }
        } elseif ($action === 'upsert_trip') {
            $kode = trim((string)($payload['kodeTugas'] ?? ''));
            if ($kode !== '') {
                foreach ($collections as $col) {
                    if (isset($payload[$col]) && is_array($payload[$col])) {
                        $doc = $payload[$col];
                        $docKey = jnt_resolve_trip_doc_key($col, $doc, $kode);
                        if ($docKey === '') $docKey = $kode;
                        $doc['id'] = $doc['id'] ?? $docKey;
                        $doc['kodeTugas'] = $doc['kodeTugas'] ?? $docKey;
                        $doc['_archivedInHosting'] = true;
                        $existing = $store[$col][$docKey] ?? [];
                        $store[$col][$docKey] = jnt_compact_trip_doc($col, array_merge($existing, $doc));
                        $savedCount++;
                    }
                }
            }
        } else {
            // upsert_batch: mendukung format { trips: [ { kodeTugas, incoming, sla_outbound, monitoring_4h, ... } ] }
            // maupun format per-koleksi { incoming: [...], sla_outbound: [...], monitoring_4h: [...], sla_return: [...] }
            if (isset($payload['trips']) && is_array($payload['trips'])) {
                foreach ($payload['trips'] as $bundle) {
                    if (!is_array($bundle)) continue;
                    $kode = trim((string)($bundle['kodeTugas'] ?? ''));
                    foreach ($collections as $col) {
                        if (isset($bundle[$col]) && is_array($bundle[$col])) {
                            $doc = $bundle[$col];
                            $docKey = jnt_resolve_trip_doc_key($col, $doc, $kode);
                            if ($docKey === '') continue;
                            $doc['id'] = $doc['id'] ?? $docKey;
                            $doc['kodeTugas'] = $doc['kodeTugas'] ?? $docKey;
                            $doc['_archivedInHosting'] = true;
                            $existing = $store[$col][$docKey] ?? [];
                            $store[$col][$docKey] = array_merge($existing, $doc);
                            $savedCount++;
                        }
                    }
                }
            }

            foreach ($collections as $col) {
                if (isset($payload[$col]) && is_array($payload[$col])) {
                    foreach ($payload[$col] as $doc) {
                        if (!is_array($doc)) continue;
                        $docKey = jnt_resolve_trip_doc_key($col, $doc, '');
                        if ($docKey === '') continue;
                        $doc['id'] = $doc['id'] ?? $docKey;
                        $doc['kodeTugas'] = $doc['kodeTugas'] ?? $docKey;
                        $doc['_archivedInHosting'] = true;
                        $existing = $store[$col][$docKey] ?? [];
                        $store[$col][$docKey] = jnt_compact_trip_doc($col, array_merge($existing, $doc));
                        $savedCount++;
                    }
                }
            }
        }

        $store['updatedAt'] = gmdate('c');

        ftruncate($fp, 0);
        rewind($fp);
        fwrite($fp, json_encode($store, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
        fflush($fp);
        flock($fp, LOCK_UN);
    }
    fclose($fp);

    echo json_encode([
        'success' => true,
        'action' => $action,
        'savedCount' => $savedCount,
        'deletedCount' => $deletedCount,
        'updatedAt' => gmdate('c')
    ]);
    exit;
}

http_response_code(405);
echo json_encode(['success' => false, 'message' => 'Metode HTTP tidak didukung']);
