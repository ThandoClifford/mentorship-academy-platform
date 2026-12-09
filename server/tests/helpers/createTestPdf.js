export default function createTestPdf() {
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj',
  ];
  let contents = '%PDF-1.4\n';
  const offsets = [0];

  objects.forEach((object) => {
    offsets.push(Buffer.byteLength(contents, 'ascii'));
    contents += `${object}\n`;
  });

  const crossReferenceOffset = Buffer.byteLength(contents, 'ascii');
  contents += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach((offset) => {
    contents += `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  contents += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\n`;
  contents += `startxref\n${crossReferenceOffset}\n%%EOF\n`;
  return Buffer.from(contents, 'ascii');
}
