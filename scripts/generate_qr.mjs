/**
 * Printable QR Code Generator for the Indian Wedding WebAR Invitation.
 * Encodes the deployed HTTPS URL with High (H) error correction and a 4-module quiet zone.
 *
 * Usage:
 *   node scripts/generate_qr.mjs https://prathameshpatelmumbai.github.io/AR-WEDDING-QRscanner/
 */

import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';

const DEFAULT_URL = 'https://prathameshpatelmumbai.github.io/AR-WEDDING-QRscanner/';
const targetUrl = process.argv[2] || DEFAULT_URL;
const outDir = path.resolve(process.cwd(), 'public', 'qr');
fs.mkdirSync(outDir, { recursive: true });

const pngPath = path.join(outDir, 'wedding-qr-printable.png');
const svgPath = path.join(outDir, 'wedding-qr-printable.svg');

const qrOptions = {
  errorCorrectionLevel: 'H', // 30% damage recovery -> essential for partial occlusion & tilt
  margin: 4,                  // Full 4-module quiet zone around QR boundary
  width: 1200,                // 1200px @ 300 DPI = crisp up to 10cm print
  color: {
    dark: '#1F030A',          // Ultra-high contrast deep maroon-black for reliable jsQR detection
    light: '#FFFFFF',         // Pure matte white background
  },
};

await QRCode.toFile(pngPath, targetUrl, qrOptions);
const svgStr = await QRCode.toString(targetUrl, { ...qrOptions, type: 'svg' });
fs.writeFileSync(svgPath, svgStr, 'utf8');

console.log('Generated printable wedding AR QR codes:');
console.log(`  URL : ${targetUrl}`);
console.log(`  PNG : ${pngPath}`);
console.log(`  SVG : ${svgPath}`);
console.log('');
console.log('Print-Size Recommendations (matches config.json qr.physicalWidthMeters = 0.05):');
console.log('  - Minimum reliable QR matrix width: 3.5 cm (with 4mm white quiet zone)');
console.log('  - Recommended table/card QR width : 5.0 cm x 5.0 cm (default config!)');
console.log('  - Large poster/standee QR width   : 8.0 cm - 12.0 cm (update config.json physicalWidthMeters)');
console.log('  - Paper finish                    : Matte uncoated cardstock (avoid glossy lamination glare)');
