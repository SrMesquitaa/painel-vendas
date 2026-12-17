// Configuração lida das variáveis de ambiente (definidas na Vercel).

export const config = {
  // Planilha "1 Parcela do Vendedor - copia"
  vendasSheetId:
    process.env.VENDAS_SHEET_ID || "1LiMLUeWHV4J-EI7rkS9dTmrgsXXTMHmkFXq0CO9987k",
  abaPagamentos: process.env.ABA_PAGAMENTOS || "Pagamentos",
  abaPgtos150: process.env.ABA_PGTOS150 || "Pgtos 150%",

  // Planilha "Parcela do Vendedor NDI SP"
  ndiSheetId: process.env.NDI_SHEET_ID || "1XKIldZLkxG52KOGAivfOHCsgqUOCnV8ML9m7Uo9IMDA",
  abaPim: process.env.ABA_PIM || "PIM 2025/26",
  abaPericia: process.env.ABA_PERICIA || "PERICIA 2025/26",
  // Planilha "COBRANÇAS PIM" (PIM fora de SP), aba PIM 2024
  pimGeralSheetId: process.env.PIM_GERAL_SHEET_ID || "1GREaMDuMqvZ9MpOsoF22jXvo3aXerCRVn1cZ1BmbKUc",
  abaPimGeral: process.env.ABA_PIM_GERAL || "PIM 2024",
  abaMpe: process.env.ABA_MPE || "MPE SP",
  abaVitPim: process.env.ABA_VIT_PIM || "VITALICIO PIM",
  abaVitInd: process.env.ABA_VIT_IND || "VITALICIO IND",
  abaAdtPim: process.env.ABA_ADT_PIM || "ADIANT. PIM",
  abaAdtInd: process.env.ABA_ADT_IND || "ADIANT. IND",

  // Planilhas "CONFIRMAÇÃO 2ª" e "CONFIRMAÇÃO 3º" (aba Período): histórico do índice de confirmação
  confirma2SheetId: process.env.CONFIRMA2_SHEET_ID || "1C_HpcWhEP3xwSrnICrm9sQgBGqQM32095DCottkHe2w",
  confirma3SheetId: process.env.CONFIRMA3_SHEET_ID || "1bOleRC3YVZwhP_OmkewaazctkVjbpHe24012708Ig-Y",
  abaConfPeriodo: process.env.ABA_CONF_PERIODO || "Período",

  // Planilha "BASES IND, PIM E CONFIRMAÇÃO" (mesma base do Power BI de produção)
  producaoSheetId: process.env.PRODUCAO_SHEET_ID || "1hqr9GdFKfnlgxa6aE8k09nKBsBPJtDi3LHf_uQP0ryQ",

  // Planilha separada onde ficam os logins dos supervisores (aba "Usuarios")
  acessosSheetId: process.env.ACESSOS_SHEET_ID || "",
  abaUsuarios: process.env.ABA_USUARIOS || "Usuarios",
  // LIVRO 2025 (dono das empresas PIM pelo código de 5 dígitos), usado nos estornos da Hapvida
  // "PIM ESPELHO LIVRO 2023/2024/2025" (ti@amels.com.br); data/livro.json fica como reserva
  // PLANILHA AUDITORIA (da cobrança): aba BASE AUDITORIA
  auditoriaSheetId: process.env.AUDITORIA_SHEET_ID || "1dkwL0DSfBlZ8BWaISkWevDY2AZf8hkIxQZUOcofJRXw",
  abaAuditoria: process.env.ABA_AUDITORIA || "BASE AUDITORIA",
  // planilhas de COBRANÇAS (robô hapvida-cobrancas: marca PG nas parcelas confirmadas)
  cobrancasSheetId: process.env.COBRANCAS_SHEET_ID || "1nFOO8SW88r-xB3ZevCDwFtXxilDyOrUL4H7MZRwAGlY",
  abaCobrancas: process.env.ABA_COBRANCAS || "CONFIRMAÇÃO",
  cobrancasSpSheetId: process.env.COBRANCAS_SP_SHEET_ID || "10izHjb7jvpAHoodMVbgbw2TOmlaHmgh8Y4-OsE4JooE",
  abaCobrancasSp: process.env.ABA_COBRANCAS_SP || "BASE SP",
  livroSheetId: process.env.LIVRO_SHEET_ID || "1UsWGJrGn8iE07WuG-1zLoh5pLhkSadlBTZClX3WmGWc",

  // Conta de serviço do Google (JSON inteiro em uma variável)
  googleCredentials: process.env.GOOGLE_SERVICE_ACCOUNT_JSON || "",

  // Login master fixo (sempre funciona, mesmo se a planilha de acessos falhar)
  masterLogin: (process.env.MASTER_LOGIN || "").trim().toLowerCase(),
  masterPasswordHash: process.env.MASTER_PASSWORD_HASH || "",
  masterPassword: process.env.MASTER_PASSWORD || "",

  // Segredo para assinar a sessão (string longa e aleatória)
  sessionSecret: process.env.SESSION_SECRET || "dev-only-secret-troque-isto-na-vercel-1234567890",

  // Token que o robô da Hapvida (GitHub Actions) usa para enviar os dados ao painel
  hapvidaToken: process.env.HAPVIDA_TOKEN || "",

  // Token que o vendas-form usa pra consultar o status de pagamento (/api/consulta-status)
  vendasFormToken: process.env.VENDAS_FORM_TOKEN || "",

  // Minutos que os dados ficam em cache antes de reler a planilha
  cacheMinutos: Number(process.env.CACHE_MINUTOS || 5),
};

// Sem credenciais do Google → modo demonstração com dados fictícios.
export const isDemo = !config.googleCredentials;
