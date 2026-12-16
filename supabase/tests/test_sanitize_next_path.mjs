// ============================================================================
// TEST SCRIPT: test_sanitize_next_path.mjs
// DESKRIPSI: Verifikasi fungsi sanitizeNextPath terhadap serangan Open Redirect
//            (Protokol ganda //, backslash /\, skema asing, dan path traversal)
// ============================================================================

import { sanitizeNextPath } from '../../src/utils/auth-url.ts';
import assert from 'node:assert/strict';

const ORIGIN = 'https://bem.stmik.tazkia.ac.id';

console.log('=== MEMULAI TEST UNIT sanitizeNextPath ===');

// 1. Kasus Valid
assert.equal(sanitizeNextPath('/dashboard', ORIGIN, ['/dashboard']), '/dashboard', 'Gagal: /dashboard');
assert.equal(sanitizeNextPath('/dashboard/artikel', ORIGIN, ['/dashboard']), '/dashboard/artikel', 'Gagal: /dashboard/artikel');
assert.equal(sanitizeNextPath('/dashboard/artikel?tab=pending', ORIGIN, ['/dashboard']), '/dashboard/artikel?tab=pending', 'Gagal: query string');
assert.equal(sanitizeNextPath('/admin', ORIGIN, ['/admin', '/dashboard']), '/admin', 'Gagal: /admin');
assert.equal(sanitizeNextPath('/admin/berita', ORIGIN, ['/admin']), '/admin/berita', 'Gagal: /admin/berita');
console.log('[PASS] 1. Seluruh path valid lolos sanitasi.');

// 2. Kasus Penolakan Protokol Relatif // (Open Redirect)
assert.equal(sanitizeNextPath('//evil.com', ORIGIN, ['/dashboard']), null, 'Gagal: //evil.com tidak ditolak');
assert.equal(sanitizeNextPath('//google.com/dashboard', ORIGIN, ['/dashboard']), null, 'Gagal: //google.com tidak ditolak');
console.log('[PASS] 2. Protokol relatif // berhasil ditolak.');

// 3. Kasus Penolakan Backslash /\\ (Bypass Trik Windows/Chrome)
assert.equal(sanitizeNextPath('/\\evil.com', ORIGIN, ['/dashboard']), null, 'Gagal: /\\evil.com tidak ditolak');
assert.equal(sanitizeNextPath('\\evil.com', ORIGIN, ['/dashboard']), null, 'Gagal: \\evil.com tidak ditolak');
assert.equal(sanitizeNextPath('/dashboard/\\evil.com', ORIGIN, ['/dashboard']), null, 'Gagal: /dashboard/\\evil.com tidak ditolak');
console.log('[PASS] 3. Karakter backslash \\ dan /\\ berhasil ditolak.');

// 4. Kasus Penolakan Skema Berbahaya (javascript, data, http luar)
assert.equal(sanitizeNextPath('javascript:alert(1)', ORIGIN, ['/dashboard']), null, 'Gagal: javascript: tidak ditolak');
assert.equal(sanitizeNextPath('data:text/html,<script>alert(1)</script>', ORIGIN, ['/dashboard']), null, 'Gagal: data: tidak ditolak');
assert.equal(sanitizeNextPath('http://evil.com/dashboard', ORIGIN, ['/dashboard']), null, 'Gagal: http://evil.com tidak ditolak');
assert.equal(sanitizeNextPath('https://evil.com/dashboard', ORIGIN, ['/dashboard']), null, 'Gagal: https://evil.com tidak ditolak');
console.log('[PASS] 4. Skema berbahaya dan domain luar berhasil ditolak.');

// 5. Kasus Allowlist Enforcement
assert.equal(sanitizeNextPath('/artikel', ORIGIN, ['/dashboard']), null, 'Gagal: /artikel tidak boleh lolos jika allowlist hanya /dashboard');
assert.equal(sanitizeNextPath('/admin', ORIGIN, ['/dashboard']), null, 'Gagal: /admin tidak boleh lolos jika allowlist mahasiswa hanya /dashboard');
assert.equal(sanitizeNextPath('/dashboard_fake', ORIGIN, ['/dashboard']), null, 'Gagal: /dashboard_fake tidak boleh lolos');
console.log('[PASS] 5. Penegakan allowlist awalan path bekerja.');

// 6. Kasus Path Traversal (../)
assert.equal(sanitizeNextPath('/dashboard/../etc/passwd', ORIGIN, ['/dashboard']), null, 'Gagal: Path traversal tidak ditolak');
assert.equal(sanitizeNextPath('/dashboard/../../login', ORIGIN, ['/dashboard']), null, 'Gagal: Path traversal tidak ditolak');
console.log('[PASS] 6. Path traversal keluar allowlist berhasil ditolak.');

// 7. Kasus Nilai Kosong / Invalid
assert.equal(sanitizeNextPath('', ORIGIN), null);
assert.equal(sanitizeNextPath(null, ORIGIN), null);
assert.equal(sanitizeNextPath(undefined, ORIGIN), null);
assert.equal(sanitizeNextPath('   ', ORIGIN), null);
console.log('[PASS] 7. Input kosong / null ditangani dengan aman.');

console.log('>>> SEMUA 7 KELOMPOK PENGUJIAN sanitizeNextPath LOLOS (PASS) <<<');

