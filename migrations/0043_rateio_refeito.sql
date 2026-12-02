-- Rateio das NFs refeito (02/12/2026; usuário: "uma nota ficou pra trás [...] inclua essa nota retroativa e refaça o rateio de acordo
-- com as datas e abastecimentos"). refeito_em: a partir de quando o rateio do tanque foi refeito; os preços que o próprio rateio
-- travou antes disso ("Rateio das NFs (nota fechada)") voltam a ser calculados. Correção feita à mão continua travada.
ALTER TABLE bomba_rateio_inicio ADD COLUMN refeito_em TEXT;
