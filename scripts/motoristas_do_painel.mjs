// Área do motorista sem o vigia e sem o banco (02/12/2026; usuário: "Os abastecimentos recentes não estão aparecendo para os motoristas").
// O /api/motorista/dados lê do banco (gestao_painel_motorista) e, sem ele, das chaves "painel-motoristas:<0..31>" do KV, que só o vigia
// gerava (desligado desde 27/11). Este script refaz essas chaves a partir da cópia publicada dos dashboards (KV "abastecimentos-nuvem",
// a mesma que o portal mostra), com o mesmo formato do scripts/painel_motoristas.mjs. Rodar depois de cada publicação manual.
// Uso: node scripts/motoristas_do_painel.mjs            (baixa a cópia do KV, gera e publica)
//      node scripts/motoristas_do_painel.mjs --so-gerar (gera o arquivo em .dados/ e não publica)
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { gerar } from './painel_motoristas.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NS = 'c1e0aea8033e47bdbec6baab123067a6';
const PASTA = path.join(RAIZ, '.dados', 'motoristas');
const wrangler = (args) => execFileSync('npx', ['--yes', 'wrangler@4', ...args, '--namespace-id', NS, '--remote'],
  { cwd: RAIZ, stdio: ['ignore', 'pipe', 'ignore'], shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 });

// último dia (yyyy-mm-dd) de um arquivo no formato dos painéis
export const ultimoDia = (d) => new Date(d.col.data.reduce((m, x) => (x > m ? x : m), -Infinity) * 864e5).toISOString().slice(0, 10);

export function principal(soGerar = process.argv.includes('--so-gerar')) {
  fs.mkdirSync(PASTA, { recursive: true });
  const copia = path.join(PASTA, 'abastecimentos-nuvem.json');
  fs.writeFileSync(copia, wrangler(['kv', 'key', 'get', 'abastecimentos-nuvem']));
  const d = JSON.parse(fs.readFileSync(copia, 'utf8'));
  if (!d || !d.col || !d.dic || !d.linhas) throw new Error('A cópia "abastecimentos-nuvem" do KV não está no formato dos painéis.');
  const r = gerar(copia, path.join(PASTA, 'painel-motoristas.json'));
  const ate = ultimoDia(d);
  // caminho relativo: o da pasta do projeto tem espaços e acentos, que o shell do Windows quebra
  if (!soGerar) wrangler(['kv', 'bulk', 'put', path.relative(RAIZ, r.arquivo).replace(/\\/g, '/')]);
  fs.rmSync(copia, { force: true });   // a cópia tem nomes de motoristas: não fica guardada
  if (!soGerar) fs.rmSync(r.arquivo, { force: true });
  return { ...r, ate, publicado: !soGerar };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = principal();
  console.log(`Área do motorista: ${r.motoristas} motoristas, ${r.linhas} abastecimentos até ${r.ate}` + (r.publicado ? ', publicado no KV.' : ' (só gerado).'));
}
