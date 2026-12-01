-- Controle de Hodômetro (01/12/2026; usuário: "Alguns carros como o HFD9565 já viraram o hodômetro (mais de 1 milhão de KM), faça com que
-- isso seja ligado ao KM do carro. Pra isso crie uma tela nova [...] nele vou poder editar os KM's e "virar" esse KM após o 1 milhão").
-- km_viradas (Consulta de KM, migração 0011) passa a guardar qualquer ajuste do km da placa a partir de um dia: virada = +1.000.000
-- (o padrão, como antes); ajuste = diferença entre o km real e o hodômetro informado (ex.: painel trocado). O km "real" de uma leitura
-- = hodômetro + soma dos ajustes que valem para ela (public/gestao/lib/hodometro.js); usado na Consulta de KM e na manutenção preventiva.
ALTER TABLE km_viradas ADD COLUMN km INTEGER NOT NULL DEFAULT 1000000;
ALTER TABLE km_viradas ADD COLUMN motivo TEXT;
