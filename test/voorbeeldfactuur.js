// Maakt een eenvoudige inkoopfactuur als PDF (met tekst), om het herkennen te testen.
import PDFDocument from 'pdfkit';

export function maakVoorbeeldfactuur() {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const delen = [];
    doc.on('data', (d) => delen.push(d));
    doc.on('end', () => resolve(Buffer.concat(delen)));
    doc.fontSize(18).text('NailSupplies Nederland B.V.');
    doc.fontSize(10).text('Industrieweg 4, 3821 AB Amersfoort');
    doc.text('www.nailsupplies.nl  ·  KvK 12345678  ·  BTW-nr NL123456789B01');
    doc.moveDown(2).fontSize(16).text('FACTUUR');
    doc.fontSize(10).text('Factuurnummer:', 50, 200); doc.text('NS-2026-04817', 200, 200);
    doc.text('Factuurdatum:', 50, 215); doc.text('3 december 2026', 200, 215);
    doc.text('Vervaldatum:', 50, 230); doc.text('17-12-2026', 200, 230);
    let y = 280;
    for (const [o, b] of [['BIAB Builder gel 15ml (3x)', '€ 59,85'], ['Vijlen 100/180 (50 st.)', '€ 24,50'], ['Verzendkosten', '€ 6,95']]) { doc.text(o, 50, y); doc.text(b, 420, y); y += 15; }
    y += 10;
    for (const [o, b] of [['Subtotaal excl. btw', '€ 75,50'], ['BTW 21%', '€ 15,86'], ['Totaal incl. btw', '€ 91,36']]) { doc.text(o, 50, y); doc.text(b, 420, y); y += 15; }
    doc.end();
  });
}
