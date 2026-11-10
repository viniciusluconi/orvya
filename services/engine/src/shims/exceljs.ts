// core/reports.ts continua igual ao original, inclusive com `buildXlsx`, mas as planilhas agora são geradas no
// Laravel (PhpSpreadsheet). O serviço não carrega a biblioteca; se algo chamar `buildXlsx`, o erro é explícito.
const unavailable = (): never => {
  throw new Error('Planilhas XLSX são geradas pelo backend Laravel.');
};

class Workbook {
  constructor() {
    unavailable();
  }
}

const ExcelJS = { Workbook } as unknown as { Workbook: new () => any };

export default ExcelJS;
