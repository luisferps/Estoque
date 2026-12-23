// netlify/functions/_helpers.js
// Helpers compartilhados pelos três feeds XML.

// Escape de caracteres XML especiais para atributos e conteúdo sem CDATA.
function xmlEscape(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// Envolve conteúdo em CDATA — usado para títulos, descrições, nomes (qualquer
// campo que possa conter acentos, aspas ou caracteres especiais).
function cdata(str) {
  if (str === null || str === undefined || str === "") return "<![CDATA[]]>";
  // Remove caracteres de controle inválidos em XML
  const clean = String(str).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
  // Escapa fechamento de CDATA dentro do conteúdo
  return `<![CDATA[${clean.replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;
}

// Normaliza URL do Cloudinary para garantir extensão .jpg e qualidade automática.
// Os portais (especialmente Chaves na Mão e Meta) leem a extensão da URL para
// determinar o formato — URLs sem extensão são rejeitadas ou tratadas mal.
function normalizeImageUrl(url) {
  if (!url) return "";
  let u = String(url).trim();
  if (!u) return "";
  // Injeta transformação Cloudinary: força JPG + qualidade automática
  if (u.includes("/upload/") && !u.includes("/upload/f_") && !u.includes("/upload/q_")) {
    u = u.replace("/upload/", "/upload/f_jpg,q_auto:good/");
  }
  // Remove query string, se houver
  u = u.split("?")[0];
  // TROCA a extensão por .jpg (nunca concatena). Concatenar gerava ".png.jpg"
  // e ".webp.jpg", que o Cloudinary devolve como 404 e o portal não baixa.
  u = u.replace(/\.(jpe?g|png|webp|gif|bmp|tiff?|heic|heif|avif)$/i, "");
  u += ".jpg";
  return u;
}

// Converte valor para inteiro, removendo "R$", pontos e vírgulas brasileiras.
// IMPORTANTE: assume formato BR para VALORES MONETÁRIOS (ponto = milhar,
// vírgula = decimal). Ex: "350.000,50" -> 350001. NÃO use para metragem
// (que vem do input HTML com ponto decimal) — use toMetros para isso.
function toInt(val) {
  if (val === null || val === undefined || val === "") return 0;
  const num = parseFloat(
    String(val).replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", ".")
  );
  return isNaN(num) ? 0 : Math.round(num);
}

// Converte valor para float (mantém casas decimais). Mesmo formato BR do toInt.
function toFloat(val) {
  if (val === null || val === undefined || val === "") return 0;
  const num = parseFloat(
    String(val).replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", ".")
  );
  return isNaN(num) ? 0 : num;
}

// Converte METRAGEM para inteiro arredondado.
// Os campos de metragem vêm do input HTML type="number", que usa PONTO como
// separador decimal (ex: "538.34") e nunca tem separador de milhar (a regra do
// cadastro é digitar só números). Por isso aqui o ponto é tratado como DECIMAL
// (ao contrário de toInt, que o trata como milhar para valores em R$).
// Também aceita vírgula como decimal, por segurança. Arredonda para o inteiro
// mais próximo, que é o que os portais esperam na área.
function toMetros(val) {
  if (val === null || val === undefined || val === "") return 0;
  const limpo = String(val).replace(/[^\d.,-]/g, "").replace(",", ".");
  const num = parseFloat(limpo);
  return isNaN(num) ? 0 : Math.round(num);
}

// Imóvel só é divulgado se status for "Disponível" (ou vazio, como fallback).
// Reservado / Vendido / Alugado são excluídos automaticamente.
function isDisponivel(imovel) {
  const status = (imovel.status || "").toLowerCase().trim();
  // Só "disponível" (ou sem status) conta como disponível para os portais.
  // "Reservado", "Vendido", "Alugado" são explicitamente bloqueados.
  return status === "disponível" || status === "disponivel" || status === "";
}

// Versão estrita: só aceita explicitamente "disponível" (para feeds de portais)
function isDisponivelEstrito(imovel) {
  const status = (imovel.status || "").toLowerCase().trim();
  return status === "disponível" || status === "disponivel";
}

// Visibilidade pública (campo "visibilidade" do cadastro). Controla onde o
// imóvel aparece, independente do status. Valores possíveis:
//   "Site e portais" (ou vazio) → aparece em tudo
//   "Ocultar do site"     → some do site, continua nos portais
//   "Ocultar dos portais" → continua no site, some dos feeds
//   "Ocultar de tudo"     → some do site e dos portais
function apareceNosPortais(imovel) {
  const v = (imovel.visibilidade || "").trim();
  return v !== "Ocultar dos portais" && v !== "Ocultar de tudo";
}

function apareceNoSite(imovel) {
  const v = (imovel.visibilidade || "").trim();
  return v !== "Ocultar do site" && v !== "Ocultar de tudo";
}

// Canais automáticos: publicam por padrão (com base na visibilidade do imóvel).
// A caixinha do canal é só indicador/opt-out — só NÃO publica se foi desmarcada de propósito.
const CANAIS_AUTO_FEED = ["Canal Pro", "Chaves na Mão", "Catálogo Meta"];

// Verifica se o imóvel deve ser anunciado no canal informado.
function temFlagAnuncio(imovel, canal) {
  const info = imovel.anuncios && imovel.anuncios[canal];
  if (CANAIS_AUTO_FEED.includes(canal)) {
    // ausente ou ativo:true -> publica;  ativo:false -> opt-out explícito
    if (info && info.ativo === false) return false;
    return true;
  }
  // demais canais (manuais): só publica se marcado
  return !!(info && info.ativo);
}

// URL pública do imóvel no site (usada como deep-link nos feeds).
function urlPublica(imovel, baseUrl) {
  return `${baseUrl.replace(/\/$/, "")}/imovel/${imovel.id}`;
}

// ─── Cadastro central de tipos (fonte única, gerenciado no painel WA) ───
// Os feeds buscam a lista central pra resolver o "comportamento" de cada tipo
// (terreno / construcao / simples) e o código VRSync. Assim, tipos novos
// nunca são excluídos silenciosamente — caem num genérico por comportamento.
const TIPOS_CENTRAL_ENDPOINT =
  "https://agentes-de-whatsapp-production.up.railway.app/scheduler/tipos-imovel";

async function carregarTiposCentral() {
  try {
    const r = await fetch(TIPOS_CENTRAL_ENDPOINT);
    if (!r.ok) return [];
    const data = await r.json();
    return Array.isArray(data && data.tipos) ? data.tipos : [];
  } catch (e) {
    console.log("[feeds] Falha ao carregar tipos central:", e.message);
    return [];
  }
}

// Acha o tipo central correspondente ao nome (ou id) gravado no imóvel.
function acharTipoCentral(tiposCentral, nomeOuId) {
  const n = String(nomeOuId || "").trim().toLowerCase();
  if (!n) return null;
  return (tiposCentral || []).find(
    (t) =>
      String(t.nome || "").trim().toLowerCase() === n ||
      String(t.id || "").trim().toLowerCase() === n
  ) || null;
}

// ─── Características / comodidades dos imóveis ───
// Extrai itens REAIS do imóvel (campo "extras" digitado pelo corretor + booleanos
// do lote + derivados seguros). Nunca inventa comodidade física que o imóvel
// possa não ter. Alimenta as características dos portais (sobe a nota do anúncio).
function _extrasLista(imovel) {
  return String(imovel.extras || "")
    .split(/\r?\n|;/)
    .map((s) => s.replace(/^[-•\s]+/, "").trim())
    .filter(Boolean);
}

// Cada regra: [regex, FeatureVRSync, ItemChaves, grupoChaves('comum'|'privativa')]
const _REGRAS_CARACTERISTICAS = [
  [/piscina aquec/i, "Heated Pool", "Piscina Aquecida", "comum"],
  [/piscina/i, "Pool", "Piscina", "comum"],
  [/churrasq/i, "BBQ", "Churrasqueira", "comum"],
  [/academia|fitness/i, "Gym", "Academia", "comum"],
  [/sal[ãa]o de festa/i, "Party Room", "Salão de Festas", "comum"],
  [/sal[ãa]o de jogos|jogos/i, "Game room", "Salão de Jogos", "comum"],
  [/playground/i, "Playground", "Playground", "comum"],
  [/quadra/i, "Sports Court", "Quadra Poliesportiva", "comum"],
  [/sauna/i, "Sauna", "Sauna", "comum"],
  [/espa[çc]o gourmet|gourmet/i, "Gourmet Area", "Espaço Gourmet", "comum"],
  [/portaria 24|porteiro 24|seguran[çc]a 24/i, "Concierge 24h", "Portaria 24 Horas", "comum"],
  [/portaria|porteiro/i, "Controlled Access", "Portaria", "comum"],
  [/elevador/i, "Elevator", "Elevador", "comum"],
  [/coworking/i, "Coworking", "Coworking", "comum"],
  // privativas
  [/varanda gourmet/i, "Gourmet Balcony", "Varanda Gourmet", "privativa"],
  [/varanda|sacada/i, "Balcony", "Varanda", "privativa"],
  [/closet/i, "Closet", "Closet", "privativa"],
  [/lavabo/i, "Lavabo", "Lavabo", "privativa"],
  [/arm[áa]rio/i, "Builtin Wardrobe", "Armários Embutidos", "privativa"],
  [/cozinha americana/i, "American Kitchen", "Cozinha Americana", "privativa"],
  [/mobiliad/i, "Furnished", "Mobiliado", "privativa"],
  [/ar.?condicionado/i, "Cooling", "Ar Condicionado", "privativa"],
  [/lareira/i, "Fireplace", "Lareira", "privativa"],
  [/hidromass/i, "Whirlpool", "Hidromassagem", "privativa"],
  [/escrit[óo]rio|home office/i, "Home Office", "Escritório", "privativa"],
  [/quintal/i, "Backyard", "Quintal", "privativa"],
  [/jardim/i, "Garden Area", "Jardim", "privativa"],
];

function caracteristicasImovel(imovel) {
  const features = new Set();   // VRSync (Canal Pro)
  const comum = new Set();      // Chaves área comum
  const privativa = new Set();  // Chaves área privativa
  // (Luis 23/12 03h53) as caixinhas do cadastro (caracImovel / caracCondominio) entram junto com o texto de extras
  const caixas = [].concat(Array.isArray(imovel.caracImovel) ? imovel.caracImovel : [], Array.isArray(imovel.caracCondominio) ? imovel.caracCondominio : []);
  const texto = _extrasLista(imovel).concat(caixas).join(" | ");

  for (const [re, feat, item, grupo] of _REGRAS_CARACTERISTICAS) {
    if (re.test(texto)) {
      features.add(feat);
      (grupo === "comum" ? comum : privativa).add(item);
    }
  }

  // Itens verdadeiros derivados de campos do cadastro (sem inventar):
  if (imovel.asfalto) features.add("Paved Street");
  if (imovel.esquina) features.add("Corner Property");
  if (imovel.muro) features.add("Fence");
  if (imovel.condominio) { features.add("Fenced Yard"); comum.add("Portaria"); }
  if (toInt(imovel.garagens) > 0) { features.add("Parking Garage"); privativa.add("Garagem"); }
  // (Luis 12/12 08h03 + Gemini) mobília pelo campo próprio: "Furnished" só pra Mobiliado (o VRSync não tem semimobiliado; armário não é mobiliado)
  if (imovel.mobilia === "Mobiliado") { features.add("Furnished"); privativa.add("Mobiliado"); }
  else if (["Semimobiliado", "Sem mobília", "Não mobiliado", "Somente armários"].includes(imovel.mobilia) || /semi.?mobiliad/i.test(texto)) { features.delete("Furnished"); privativa.delete("Mobiliado"); }

  // Garante pelo menos 1 característica (sem comodidade física falsa):
  // usa itens de localização, quase sempre verdadeiros em área urbana.
  if (features.size === 0) {
    features.add("Close to shopping centers");
    features.add("Close to public transportation");
  }
  if (comum.size === 0 && privativa.size === 0) {
    privativa.add("Área de Serviço");
  }

  return {
    features: [...features],
    chavesComum: [...comum],
    chavesPrivativa: [...privativa],
  };
}

// (Luis 23/12/2026 03h27) anúncio nos portais leva só o nome da rua: nunca quadra, lote,
// número de apartamento, edifício, bloco, esquina ou link do mapa (o campo "endereço" do
// cadastro é interno e tem tudo isso; o Chaves na Mão mostrava inteiro).
function ruaParaPortal(endereco) {
  let t = String(endereco || "").replace(/https?:\/\/\S+/gi, " ").replace(/\b(maps\.app\.goo\.gl|goo\.gl)\/\S*/gi, " ");
  t = t.split(/[,;\n(]/)[0];
  const corte = t.search(/\s(-\s)?(q(d|uadra)?\.?[\s-]*[0-9a-z]{1,4}\b|quadra\b|l(t|ote|otes)?\.?[\s-]*\d|lote|lotes|esq\b|esq\.|esquina|ap(to|t)?\.?\s*\d|apartamento|casa\s*\d|bloco|torre|ed\.|ed\s|edif|cond\.|condom[ií]nio|n[º°o]\.?\s*\d|s\/n)/i);
  if (corte > 0) { const cortado = t.slice(0, corte); if (!/^\s*(rua|r\.|avenida|av\.?|alameda|al\.|pra[çc]a|via|travessa|rodovia|estrada|viela)\s*$/i.test(cortado)) t = cortado; } // "Rua Q 5" é nome de rua, não quadra
  t = t.replace(/\s+/g, " ").replace(/[\s\-–,.]+$/, "").trim();
  return /[a-zà-ú]/i.test(t) ? t : "";
}

module.exports = {
  ruaParaPortal,
  xmlEscape,
  cdata,
  normalizeImageUrl,
  toInt,
  toFloat,
  toMetros,
  isDisponivel,
  isDisponivelEstrito,
  apareceNosPortais,
  apareceNoSite,
  temFlagAnuncio,
  urlPublica,
  carregarTiposCentral,
  acharTipoCentral,
  caracteristicasImovel,
};
