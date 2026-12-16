/**
 * Stands in for pdfkit in unit tests: its font library is an ES module, which Jest cannot load. No unit test draws a
 * PDF; the built API loads the real one (Node 22.12 or later).
 */
module.exports = class PDFDocument {
  constructor() {
    throw new Error("pdfkit is not available in unit tests");
  }
};
