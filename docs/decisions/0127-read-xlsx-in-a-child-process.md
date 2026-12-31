# 0127 — Uploaded XLSX files are read in a separate process

**Status:** accepted (2026-12-31, issue #1096)

## Context
The size limits on an upload do not bound the work a spreadsheet library does with its content: a small file can need far
more time or memory than one request should get. Refusing particular constructs one by one cannot promise that none is
left, and ExcelJS gives no option to skip some of them.

## Decision
ExcelJS runs in a child process (`xlsxRowsChild.cjs`) with a deadline, a heap cap and a cap on its output. It returns
plain rows, at most as many as the parser looks at. Parts that never change a cell value are skipped, so ordinary
templates that use them read quickly.

A worker thread was tried and rejected: reaching its heap limit could end the whole Node process.

## Consequences
An XLSX import starts a Node process, which adds a few hundred milliseconds. `exceljs` is a server external package and
the child script is named in `outputFileTracingIncludes`, because no import points at it. A new build or hosting setup
must keep both. A very wide or heavily formatted sheet may be refused; CSV remains the way in.
