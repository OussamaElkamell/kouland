import { cell, csvFile } from "./csv";

describe("CSV files", () => {
  it("keeps numbers as numbers, also negative ones", () => {
    expect(cell(-12.5)).toBe("-12.5");
  });

  it("does not let a spreadsheet run text as a formula", () => {
    expect(cell("=HYPERLINK(1)")).toBe(`"'=HYPERLINK(1)"`);
    expect(cell("-1+1")).toBe(`"'-1+1"`);
  });

  it("quotes text and marks the file as UTF-8", () => {
    expect(csvFile([["Zoë", 'say "hi"', 2]])).toBe('﻿"Zoë","say ""hi""",2\r\n');
  });
});
