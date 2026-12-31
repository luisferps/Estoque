import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { db } from "../firebase";
import {
  TRANSACOES, ESTADOS_IMOVEL, CONDICOES, CANAIS, CANAIS_VENDA, emptyForm
} from "../constants";
import { useImoveis, useTipos } from "../shared/hooks";
import { useUserRole, usuarioSSO, ehDiretorEfetivo, perfilSSO, cpfSSO } from "../shared/userRole";
import {
  formatBRL, formatTel, telBRValido, linkWhats, gerarDescricao, uploadToCloudinary, buscarCEP,
  ehTerreno, ehConstrucao, tipoEhLotePorNome, geocodificarEndereco, gerarCodigoImovel, reservarCodigoImovel, aluguelSemInclusos } from "../shared/utils";
import { btnPrimary } from "../shared/styles";
import { LOGO_URL, CLOUDINARY_CLOUD, CLOUDINARY_PRESET } from "../constants";
import FotosGrid from "../shared/FotosGrid";
import MapaPino from "../shared/MapaPino";
import PreviaQualidade from "./PreviaQualidade";
import { tokenSessaoSSO } from "../shared/estoqueApi";

const CANAIS_AUTO = ["Canal Pro", "Chaves na Mão", "Catálogo Meta"];

const MIGRAR_CANAIS = {
  "Whatsapp": "WhatsApp Status",
  "Grupos": "WhatsApp Grupos",
  "Google Business": "Google Posts",
  "Instagram": "Instagram Post",
  "Marketplace Facebook": "Marketplace Facebook",
};

// (Luis 12/12 08h03 e 10h) garantias da locação; sem informação, o padrão da casa é depósito caução de 3 aluguéis (marcado garantiaPadrao)
const GARANTIAS = ["Caução", "Seguro-fiança", "Fiador", "Título de capitalização", "Não exige garantia"];

const TIPOS_EM_CONDOMINIO = [
  "Casa em Condomínio",
  "Sobrado em Condomínio",
  "Lote em Condomínio",
  "Chácara em Condomínio",
];
function ehEmCondominio(tipo) {
  return TIPOS_EM_CONDOMINIO.includes(String(tipo || "").trim());
}

const BACKEND_URL = "https://agentes-de-whatsapp-production.up.railway.app";

async function salvarImovelBackend(idImovel, data) {
  const token = tokenSessaoSSO();
  if (!token) throw new Error("Sessão não encontrada. Saia e entre de novo pelo Portal.");
  const url = BACKEND_URL + (idImovel ? "/estoque/imovel/editar" : "/estoque/imovel/criar");
  const body = idImovel ? { id: idImovel, data } : { data };
  let r;
  try {
    r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw new Error("Falha de conexão com o servidor. Tente de novo em instantes.");
  }
  let j = null;
  try { j = await r.json(); } catch { j = null; }
  if (r.ok && j && j.ok) return j.id || idImovel;
  const err = (j && j.error) || ("http_" + r.status);
  const amigaveis = {
    nao_autenticado: "Sua sessão expirou. Saia e entre de novo pelo Portal.",
    sem_permissao: "Você só pode editar imóveis captados por você.",
    so_pode_criar_em_seu_nome: "O imóvel precisa ser cadastrado em seu nome.",
    nao_pode_trocar_dono: "Você não pode transferir o imóvel para outro captador.",
    imovel_nao_encontrado: "Imóvel não encontrado.",
    firestore_indisponivel: "Servidor temporariamente indisponível. Tente novamente.",
  };
  throw new Error(amigaveis[err] || ("Erro ao salvar (" + err + ")."));
}

function extrasParaTexto(v) {
  if (Array.isArray(v)) return v.filter(Boolean).join("\n");
  if (v == null) return "";
  return String(v);
}

export default function Form() {
  const navigate = useNavigate();
  const { id } = useParams();
  const { imoveis, loading } = useImoveis();
  const { tipos } = useTipos();
  const { user, perfil, isAdmin, loading: loadingRole } = useUserRole();
  const [form, setForm] = useState(emptyForm);
  const [hydrated, setHydrated] = useState(!id);
  const [iptuAno, setIptuAno] = useState(false), [iptuAnual, setIptuAnual] = useState(""); // (PEND-117) IPTU digitado por ano
  // Ao trocar de imóvel (id muda), permite nova hidratação do formulário.
  useEffect(() => { setHydrated(!id); }, [id]);
  const [histPrecos, setHistPrecos] = useState(null);
  useEffect(() => { // (PEND-32) histórico de preço do imóvel
    if (!id) return; const token = tokenSessaoSSO(); if (!token) return;
    fetch(BACKEND_URL + "/estoque/imovel/historico-precos/" + encodeURIComponent(id), { headers: { Authorization: "Bearer " + token } })
      .then(r => r.json()).then(j => { if (j && j.ok) setHistPrecos(j.itens || []); }).catch(() => {});
  }, [id]);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [organizando, setOrganizando] = useState(false);
  const [importandoDrive, setImportandoDrive] = useState(false);
  const [urlDrive, setUrlDrive] = useState('');
  const [iaTexto, setIaTexto] = useState('');
  const [iaProcessando, setIaProcessando] = useState(false);
  const [ditando, setDitando] = useState(false);
  const reconhecimentoRef = useRef(null);
  const [previaFoto, setPreviaFoto] = useState(null);
  const [telProprietarioIntl, setTelProprietarioIntl] = useState(false);
  const [mostrarCanais, setMostrarCanais] = useState(false);
  const [modalPublicar, setModalPublicar] = useState(false);
  const [modalConfirmar, setModalConfirmar] = useState(false);
  // Lista de captadores cadastrados no Supabase (via backend)
  const [listaCaptadores, setListaCaptadores] = useState([]);
  const [listaExternos, setListaExternos] = useState([]);
  const [mostrarNovoExterno, setMostrarNovoExterno] = useState(false);
  const [novoExterno, setNovoExterno] = useState({ nome: "", cpf: "", telefone: "" });
  const [salvandoExterno, setSalvandoExterno] = useState(false);
  const fileRef = useRef();

  // Carrega lista de captadores (internos) do Supabase via backend
  useEffect(() => {
    const token = tokenSessaoSSO();
    if (!token) return;
    fetch(BACKEND_URL + '/captadores/listar', {
      headers: { 'Authorization': 'Bearer ' + token }
    })
      .then(r => r.json())
      .then(j => { if (j.ok) setListaCaptadores(j.captadores || []); })
      .catch(() => {});
  }, []);

  // Carrega lista de captadores EXTERNOS (parceiros de fora, sem login)
  useEffect(() => {
    const token = tokenSessaoSSO();
    if (!token) return;
    fetch(BACKEND_URL + '/captadores-externos/listar', {
      headers: { 'Authorization': 'Bearer ' + token }
    })
      .then(r => r.json())
      .then(j => { if (j.ok) setListaExternos(j.externos || []); })
      .catch(() => {});
  }, []);

  function migrarAnuncios(anuncios) {
    if (!anuncios) return {};
    const novo = { ...anuncios };
    for (const [antigo, novoNome] of Object.entries(MIGRAR_CANAIS)) {
      if (novo[antigo] && !novo[novoNome]) {
        novo[novoNome] = novo[antigo];
        delete novo[antigo];
      }
    }
    return novo;
  }

  useEffect(() => {
    if (!id) return;
    if (loading) return;
    if (hydrated) return; // já carregado: mudanças na lista (tempo real) não podem apagar o que está sendo digitado
    const existing = imoveis.find(i => i.id === id);
    if (!existing) {
      if (imoveis.length > 0) { alert("Imóvel não encontrado."); navigate("/admin"); }
      return;
    }
    const meuEmail = (usuarioSSO() || "").toLowerCase();
    const meuCpf = cpfSSO();
    const soDig = s => String(s || "").replace(/\D/g, "");
    const souDono = !!(
      (meuCpf && existing.captadorCpf && soDig(existing.captadorCpf) === meuCpf) ||
      (meuEmail && existing.captadorEmail && String(existing.captadorEmail).toLowerCase() === meuEmail)
    );
    const ehDiretor = ehDiretorEfetivo(isAdmin);
    if (!souDono && !ehDiretor) {
      if (loadingRole) return;
      alert("Você só pode editar imóveis captados por você.");
      navigate("/admin");
      return;
    }
    setForm({ ...emptyForm, ...existing, extras: extrasParaTexto(existing.extras), anuncios: migrarAnuncios(existing.anuncios) });
    setTelProprietarioIntl((existing.telefoneProprietario || "").trim().startsWith("+"));
    setHydrated(true);
  }, [id, imoveis, loading, loadingRole, isAdmin, navigate, hydrated]);

  useEffect(() => {
    if (id) return;
    const email = usuarioSSO();
    setForm(p => {
      if (p.captadorEmail || p.captadorCpf) return p;
      return {
        ...p,
        nomeCaptador: p.nomeCaptador || perfil?.nome || "",
        telefoneCaptador: p.telefoneCaptador || perfil?.telefone || "",
        captadorEmail: email || "",
        captadorCpf: cpfSSO() || "",
        captadorUid: user?.uid || "",
      };
    });
  }, [id, perfil, user]);

  const isLote = ehTerreno(form.tipo, tipos) || tipoEhLotePorNome(form.tipo);
  const isConstrucao = ehConstrucao(form.tipo, tipos) && !isLote;
  const isRural = /ch[áa]cara|s[íi]tio|fazenda|rancho|haras/i.test(form.tipo || "");
  const isLocacao = form.transacao === "Locação";
  const isVenda = form.transacao === "Venda" || form.transacao === "Venda e Locação";
  const emCondominio = ehEmCondominio(form.tipo);
  const temCondominio = emCondominio || form.tipo === "Apartamento";

  const sf = (key, val) => setForm(p => ({ ...p, [key]: val }));

  // (Luis 23/12 03h53) características em caixinhas: a lista oficial vem de /caracteristicas.json (fonte única, também lida pelos feeds e pelo servidor)
  const [carac, setCarac] = useState(null);
  useEffect(() => {
    let vivo = true;
    fetch("/caracteristicas.json").then(r => (r.ok ? r.json() : null)).then(j => { if (vivo && j) setCarac(j); }).catch(() => { if (vivo) setCarac({ imovel: [], imovelOutras: [], condominio: {}, condominioOutras: [], terreno: { solo: [], face: [] }, categorias: [] }); });
    return () => { vivo = false; };
  }, []);
  const alternarCarac = (campo, item) => setForm(p => { const l = Array.isArray(p[campo]) ? p[campo] : []; return { ...p, [campo]: l.includes(item) ? l.filter(x => x !== item) : [...l, item] }; });
  const categoriasDoTipo = (() => { const t = String(form.tipo || "").toLowerCase(); const c = ((carac && carac.categorias) || []).find(x => new RegExp(x.tipo).test(t)); return c ? c.opcoes : []; })();
  const temAndar = /apart|cobert|flat|kitnet|studio|loft|sala/i.test(form.tipo || "");

  // (Luis 15/12, caso 11 Diego) botão "Reiniciar confirmação": telefone do dono estava errado → zera a confirmação deste imóvel
  // e a rotina da carteira confirma de novo com o número salvo, na próxima rodada do horário.
  const [reiniciando, setReiniciando] = useState(false);
  const reiniciarConfirmacao = async () => {
    if (!window.confirm("Reiniciar a confirmação deste imóvel?\n\nO histórico de confirmação é apagado e o sistema pergunta de novo ao dono, no número que está salvo, na próxima rodada do horário comercial.\n\nSe você mudou o telefone agora, salve o imóvel antes.")) return;
    const token = tokenSessaoSSO();
    if (!token) { alert("Sessão não encontrada. Saia e entre de novo pelo Portal."); return; }
    setReiniciando(true);
    try {
      const r = await fetch(BACKEND_URL + "/estoque/imovel/reiniciar-confirmacao", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify({ id }) });
      let j = null; try { j = await r.json(); } catch { j = null; }
      if (r.ok && j && j.ok) alert("Pronto. A confirmação foi reiniciada; o sistema vai perguntar ao dono (" + (j.telefone || "número salvo") + ") na próxima rodada.");
      else alert("Não consegui reiniciar (" + ((j && j.error) || ("http_" + r.status)) + ").");
    } catch (e) { alert("Falha de conexão com o servidor. Tente de novo em instantes."); }
    setReiniciando(false);
  };

  // (Luis 26/12 08h08) bloco "Avaliação da Inerente": pedir a avaliação ao Avaliador e trazer o resultado para os campos (salvar grava)
  const [avaliando, setAvaliando] = useState(false);
  const pedirAvaliacao = async () => {
    if (!window.confirm("Pedir a avaliação deste imóvel ao Avaliador?\n\nEle usa os dados salvos do cadastro. Se você mudou alguma coisa agora, salve antes.")) return;
    const token = tokenSessaoSSO();
    if (!token) { alert("Sessão não encontrada. Saia e entre de novo pelo Portal."); return; }
    setAvaliando(true);
    try {
      const r = await fetch(BACKEND_URL + "/estoque/imovel/pedir-avaliacao", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify({ id }) });
      let j = null; try { j = await r.json(); } catch { j = null; }
      if (r.ok && j && j.ok) { sf("avalNumero", String(j.numero)); alert("Avaliação nº " + j.numero + " pedida" + (j.comecou ? " e o Avaliador já começou" : "") + ". Salve o imóvel para guardar o número. Quando ficar pronta, clique em \"Trazer resultado\"."); }
      else alert("Não consegui pedir a avaliação (" + ((j && j.error) || ("http_" + r.status)) + ").");
    } catch (e) { alert("Falha de conexão com o servidor. Tente de novo em instantes."); }
    setAvaliando(false);
  };
  const trazerAvaliacao = async () => {
    const n = String(form.avalNumero || "").replace(/\D/g, "");
    if (!n) { alert("Digite o número da avaliação."); return; }
    const token = tokenSessaoSSO();
    if (!token) { alert("Sessão não encontrada. Saia e entre de novo pelo Portal."); return; }
    setAvaliando(true);
    try {
      const r = await fetch(BACKEND_URL + "/estoque/imovel/avaliacao/" + n, { headers: { Authorization: "Bearer " + token } });
      let j = null; try { j = await r.json(); } catch { j = null; }
      if (!(r.ok && j && j.ok)) alert("Não consegui ler a avaliação (" + ((j && j.error) || ("http_" + r.status)) + ").");
      else if (!j.valor_avaliado) alert("A avaliação nº " + n + " ainda não ficou pronta (situação: " + (j.situacao || "—") + ").");
      else {
        setForm(p => ({ ...p, avalValor: String(j.valor_avaliado), avalFechamento: j.preco_fechamento ? String(j.preco_fechamento) : p.avalFechamento, avalData: String(j.entregue_em || "").slice(0, 10) || p.avalData }));
        alert("Resultado trazido: valor avaliado " + formatBRL(j.valor_avaliado) + (j.preco_fechamento ? ", fechamento " + formatBRL(j.preco_fechamento) : "") + ". Confira e salve o imóvel.");
      }
    } catch (e) { alert("Falha de conexão com o servidor. Tente de novo em instantes."); }
    setAvaliando(false);
  };

  // ─── IA de cadastro: cola/dita o anúncio e preenche os campos do imóvel ───
  async function organizarCadastroIA() {
    const desc = (iaTexto || "").trim();
    if (!desc) { alert("Cole ou dite o anúncio/descrição do imóvel no campo antes de organizar com a IA."); return; }
    setIaProcessando(true);
    try {
      const r = await fetch(BACKEND_URL + "/captacao/organizar-ficha", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ descricao: desc, ficha: {} }),
      });
      const j = await r.json();
      if (!j.ok || !j.ficha) { alert("Não consegui organizar: " + (j.error || "erro")); return; }
      const fi = j.ficha;
      const norm = x => String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
      const num = x => { const n = Number(String(x == null ? "" : x).replace(/[^\d]/g, "")); return n > 0 ? n : null; };
      const tEnc = tipos.find(t => norm(t.nome) === norm(fi.tipo))
        || (norm(fi.tipo) ? tipos.find(t => norm(t.nome).startsWith(norm(fi.tipo)) || norm(fi.tipo).startsWith(norm(t.nome))) : null);
      const primeiro = (...vs) => vs.find(v => v != null && String(v).trim() !== "");
      const tEncNome = tEnc ? tEnc.nome : "";
      const ehLoteIA = !!tEncNome && (ehTerreno(tEncNome, tipos) || tipoEhLotePorNome(tEncNome));
      const transIA = TRANSACOES.find(t => norm(t) === norm(fi.transacao));
      const condIA = Array.isArray(fi.condicoes) ? CONDICOES.filter(c => fi.condicoes.some(x => norm(x) === norm(c))) : [];
      setForm(f => {
        const nf = { ...f };
        const setNum = (campo, ...vs) => { const n = num(primeiro(...vs)); if (n != null) nf[campo] = n; };
        const setTxt = (campo, v, soSeVazio) => {
          const s = v == null ? "" : String(v).trim();
          if (!s) return;
          if (soSeVazio && String(f[campo] || "").trim()) return;
          nf[campo] = s;
        };
        setTxt("titulo", fi.titulo, true);
        setTxt("descricao", fi.descricao, true);
        if (tEncNome) nf.tipo = tEncNome;
        if (transIA) nf.transacao = transIA;
        setNum("quartos", fi.quartos);
        setNum("suites", fi.suites);
        setNum("banheiros", fi.banheiros);
        setNum("garagens", fi.garagens, fi.vagas);
        const metTerreno = primeiro(fi.metragemTotal, ehLoteIA ? primeiro(fi.metragem, fi.area) : null);
        const metConstr = ehLoteIA ? null : primeiro(fi.metragem, fi.area);
        setNum("metragemTotal", metTerreno);
        setNum("metragem", metConstr);
        setTxt("bairro", fi.bairro);
        setTxt("cidade", fi.cidade);
        if (fi.estado) nf.estado = String(fi.estado).toUpperCase().slice(0, 2);
        setTxt("endereco", fi.endereco);
        const cepIA = String(fi.cep || "").replace(/\D/g, "");
        if (cepIA.length === 8) nf.cep = cepIA;
        setNum("preco", fi.preco, fi.valorVenda);
        setNum("valorAluguel", fi.valorAluguel, fi.aluguel);
        setNum("valorCondominio", fi.valorCondominio, fi.valorCondominioMensal, typeof fi.condominio === "boolean" ? null : fi.condominio);
        setNum("valorIPTU", fi.valorIPTU, fi.iptu);
        setNum("valorEntrada", fi.valorEntrada);
        setNum("valorAvaliacao", fi.valorAvaliacao);
        setTxt("nomeCondominio", fi.nomeCondominio);
        ["asfalto", "agua", "esgoto", "muro", "esquina", "retangular"].forEach(k => { if (fi[k] === true) nf[k] = true; });
        if (fi.condominio === true) nf.condominio = true;
        setTxt("frente", fi.frente);
        setTxt("laterais", fi.laterais);
        setTxt("medidas", fi.medidas);
        setTxt("permuta", fi.permuta);
        if (condIA.length) nf.condicoes = Array.from(new Set([...(f.condicoes || []), ...condIA]));
        // (Luis 23/12 05h33) a IA já devolve as caixinhas da lista oficial; junta com o que estava marcado
        ["caracImovel", "caracCondominio"].forEach(k => { if (Array.isArray(fi[k]) && fi[k].length) nf[k] = Array.from(new Set([...(f[k] || []), ...fi[k]])); });
        if (["Mobiliado", "Semimobiliado", "Somente armários", "Não mobiliado"].includes(fi.mobilia) && !f.mobilia) nf.mobilia = fi.mobilia;
        setTxt("categoria", fi.categoria, true);
        setNum("andar", fi.andar);
        setNum("predioAno", fi.predioAno);
        const extrasIA = extrasParaTexto(fi.extras).trim();
        if (extrasIA) {
          const atuais = String(f.extras || "").trim();
          nf.extras = atuais ? (atuais.includes(extrasIA) ? atuais : atuais + "\n" + extrasIA) : extrasIA;
        }
        // (Luis 29/12 09h17, PEND-231) condição comercial e recado interno vêm separados das extras e vão só para as observações internas
        if (String(fi.observacoesInternas || "").trim()) { const atu = String(f.observacoesInternas || "").trim(), novo = String(fi.observacoesInternas).trim(); nf.observacoesInternas = atu ? (atu.includes(novo) ? atu : atu + "\n" + novo) : novo; }
        setTxt("nomeProprietario", fi.nomeProprietario, true);
        setTxt("telefoneProprietario", fi.telefoneProprietario, true);
        return nf;
      });
      alert("✓ Campos preenchidos pela IA. Confira Tipo, Valor e Localização e ajuste o que precisar.");
    } catch (e) { alert("Erro ao chamar a IA: " + e.message); }
    finally { setIaProcessando(false); }
  }

  function alternarDitado() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { alert("Seu navegador não suporta ditado por voz. Use o Google Chrome no computador ou celular."); return; }
    if (ditando) { if (reconhecimentoRef.current) reconhecimentoRef.current.stop(); return; }
    const rec = new SR();
    rec.lang = "pt-BR";
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (ev) => {
      let txt = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) txt += ev.results[i][0].transcript;
      if (txt) setIaTexto(prev => (prev ? prev + " " : "") + txt.trim());
    };
    rec.onerror = () => setDitando(false);
    rec.onend = () => setDitando(false);
    reconhecimentoRef.current = rec;
    setDitando(true);
    rec.start();
  }
  const valorFinalLoc = () => (parseFloat(form.valorAluguel) || 0) + (form.condominioIncluso ? 0 : (parseFloat(form.valorCondominio) || 0)) + (form.iptuIncluso ? 0 : (parseFloat(form.valorIPTU) || 0)) || "";
  const toggleCondicao = (c) =>
    setForm(p => (c === "Financiamento" && !p.condicoes?.includes(c) && (p.semEscritura || p.emInventario || p.semHabitese)) ? (alert("Sem escritura, em inventário ou sem habite-se não aceita financiamento."), p) : ({ ...p, condicoes: p.condicoes?.includes(c) ? p.condicoes.filter(x => x !== c) : [...(p.condicoes || []), c] }));
  const toggleAnuncio = (canal) => {
    const atual = form.anuncios?.[canal];
    const isAuto = CANAIS_AUTO.includes(canal);
    const ligado = isAuto ? (atual ? atual.ativo !== false : true) : !!(atual && atual.ativo);
    const data = new Date().toLocaleDateString("pt-BR");
    const novo = ligado ? (isAuto ? { ativo: false, data } : null) : { ativo: true, data };
    setForm(p => ({ ...p, anuncios: { ...p.anuncios, [canal]: novo } }));
  };

  const telefoneValido = (value, intl) => {
    if (intl) return (value || "").trim().startsWith("+") && (value || "").trim().length >= 8;
    return telBRValido(value);
  };

  const geocodingSilencioso = async (cidade, bairro, estado, endereco, cep) => {
    if (!cidade) return;
    if (form.coordManual) return;
    const coords = await geocodificarEndereco({ endereco, bairro, cidade, estado, cep });
    // (Luis 28/12 06h59) ponto só da cidade nunca troca um ponto que já existe (era o pino caindo no centro de Aparecida)
    if (coords && !(coords.aproximado === "cidade" && form.latitude && form.longitude)) setForm(p => ({ ...p, latitude: coords.latitude, longitude: coords.longitude }));
  };

  const geoEnderecoTimer = useRef(null);
  const geocodarEnderecoDebounced = (endereco, cidade, bairro, estado, cep) => {
    if (geoEnderecoTimer.current) clearTimeout(geoEnderecoTimer.current);
    geoEnderecoTimer.current = setTimeout(() => {
      geocodingSilencioso(cidade, bairro, estado, endereco, cep);
    }, 900);
  };

  const save = async (overrides = {}) => {
    if (!form.titulo) return alert("Preencha o título.");
    if (!telefoneValido(form.telefoneProprietario, telProprietarioIntl))
      return alert("Informe o telefone do proprietário: nacional (fixo 10 dígitos ou celular 11) ou internacional (com + e código do país).");
    if (!form.nomeCaptador || !(form.captadores_detalhes || []).length)
      return alert("Selecione pelo menos um captador.");
    // Trava de sanidade da divisão: a soma das fatias precisa fechar 100%.
    if ((form.captadores_detalhes || []).length > 0) {
      const soma = (form.captadores_detalhes || []).reduce((s, c) => s + (Number(c.pct) || 0), 0);
      if (soma !== 100)
        return alert(`A divisão de comissão precisa somar 100%. Atualmente soma ${soma}%.`);
    }
    setSaving(true);
    try {
      const { id: _id, ...data } = { ...form, ...overrides };
      data.condominio = ehEmCondominio(data.tipo) || data.tipo === "Apartamento";
      if (!data.condominio) data.nomeCondominio = "";
      if (isLocacao) data.valorFinal = valorFinalLoc();
      if (!data.status) data.status = "Disponível";

      {
        const LINHA_AGIO = "Ágio / assumir financiamento";
        let linhasExtras = String(data.extras || "").split("\n").map(x => x.trim()).filter(Boolean)
          .filter(l => l.toLowerCase() !== LINHA_AGIO.toLowerCase());
        if (data._agio) linhasExtras.unshift(LINHA_AGIO);
        data.extras = linhasExtras.join("\n");
      }

      // (Luis 20/12, lote do John) retangular esconde o campo Medidas: ele não pode ficar com texto velho escondido — passa a ser frente x laterais
      if (data.retangular && String(data.frente || "").trim() && String(data.laterais || "").trim()) data.medidas = `${String(data.frente).replace(".", ",")} x ${String(data.laterais).replace(".", ",")} m`;
      // (Luis 20/12 23h08) balão nunca no anúncio, venha a linha de onde vier
      if (data.descricao) data.descricao = String(data.descricao).split("\n").filter(l => !/bal[ãa]o|parcela intermedi[áa]ria|intermedi[áa]rias?\b/i.test(l)).join("\n");
      const faltando = [];
      if (!(data.nomeProprietario || "").trim()) faltando.push("dados do proprietário");
      if (!(data.telefoneProprietario || "").trim()) faltando.push("telefone do proprietário");
      if (!(data.descricao || "").trim()) faltando.push("descrição");
      if (isLocacao) {
        if (!(String(data.valorAluguel || "")).trim()) faltando.push("valor");
      } else {
        if (!(String(data.preco || "")).trim()) faltando.push("valor");
      }
      if (!(data.cidade || "").trim() || !(data.bairro || "").trim()) faltando.push("localização");
      if (!(data.endereco || "").trim()) faltando.push("endereço");
      if (!Array.isArray(data.fotos) || data.fotos.length === 0) faltando.push("fotos");
      const temMetragemConstrucao = !!(String(data.metragem || "")).trim();
      const temMetragemTerreno = !!(String(data.metragemTotal || "")).trim();
      if (isRural) {
        if (!temMetragemConstrucao && !temMetragemTerreno) faltando.push("metragem");
      } else if (isLote) {
        if (!temMetragemTerreno) faltando.push("metragem do terreno");
      } else {
        if (!temMetragemConstrucao) faltando.push("metragem");
      }
      if (!(data.titulo || "").trim()) faltando.push("título");
      if (!(data.tipo || "").trim()) faltando.push("tipo de imóvel");
      if (!(data.transacao || "").trim()) faltando.push("tipo de transação");
      if (!(data.estadoImovel || "").trim()) faltando.push("estado do imóvel");
      if (!(data.visibilidade || "").trim()) faltando.push("visibilidade");

      if (faltando.length > 0) {
        data.status = "Aguardando finalização";
        data.faltandoFinalizar = faltando;
        const lista = faltando.map(f => "• " + f).join("\n");
        const querSalvar = window.confirm(
          "Este imóvel NÃO vai ao ar porque faltam campos obrigatórios:\n\n" + lista +
          "\n\nClique OK para salvar mesmo assim (fica \"Aguardando finalização\")," +
          "\nou Cancelar para voltar e completar agora."
        );
        if (!querSalvar) { setSaving(false); return; }
      } else {
        data.faltandoFinalizar = [];
      }

      if (!(data.codigo || "").trim() && (data.bairro || "").trim()) {
        data.codigo = await reservarCodigoImovel(db, data.bairro);
      }
      if (!data.coordManual && !data.latitude && !data.longitude && data.cidade) {
        const coords = await geocodificarEndereco({
          endereco: data.endereco, bairro: data.bairro,
          cidade: data.cidade, estado: data.estado, cep: data.cep,
        });
        if (coords) { data.latitude = coords.latitude; data.longitude = coords.longitude; }
      }
      // (Luis 23/12 03h53) a área de lazer em texto passa a sair das caixinhas do condomínio (o atendente continua lendo esse texto)
      if (Array.isArray(data.caracCondominio) && data.caracCondominio.length) data.areaLazer = data.caracCondominio.join(", ");
      await salvarImovelBackend(id, data);
      navigate("/admin");
    } catch (e) { alert("Erro: " + e.message); }
    setSaving(false);
  };

  const salvarNovoExterno = async () => {
    const nome = (novoExterno.nome || "").trim();
    if (!nome) return alert("Informe o nome do captador externo.");
    setSalvandoExterno(true);
    try {
      const token = tokenSessaoSSO();
      const r = await fetch(BACKEND_URL + "/captadores-externos/criar", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify(novoExterno),
      });
      const j = await r.json();
      if (!j.ok || !j.externo) { alert("Erro ao salvar externo."); setSalvandoExterno(false); return; }
      const ext = j.externo;
      setListaExternos(p => [...p, ext].sort((a, b) => (a.nome || "").localeCompare(b.nome || "")));
      // já adiciona como dono de fatia
      setForm(p => {
        const nova = { tipo: "externo", externo_id: ext.id, nome: ext.nome, telefone: ext.telefone || "", representante: (ext.criado_por || meuEmailAtual || "").toLowerCase(), pct: 0 };
        const det = [...(p.captadores_detalhes || []), nova];
        const eq = Math.floor(100 / det.length);
        det.forEach((c, i) => { c.pct = (i === 0) ? (100 - eq * (det.length - 1)) : eq; });
        return { ...p, captadores_detalhes: det, nomeCaptador: det.map(c => c.nome).join(", ") };
      });
      setNovoExterno({ nome: "", cpf: "", telefone: "" });
      setMostrarNovoExterno(false);
    } catch { alert("Falha de conexão ao salvar externo."); }
    setSalvandoExterno(false);
  };

  const uploadFiles = async (files) => {
    if (!files.length) return;
    files.sort((a, b) => (a.name || "").localeCompare(b.name || "", undefined, { numeric: true, sensitivity: "base" }));
    setUploading(true);
    try {
      const urls = await Promise.all(files.map(f => uploadToCloudinary(f)));
      setForm(p => ({ ...p, fotos: [...(p.fotos || []), ...urls] }));
    } catch (err) { alert("Erro upload: " + err.message); }
    setUploading(false);
  };

  // Carrega o JSZip sob demanda (CDN), sem precisar instalar nada.
  const carregarJSZip = () => new Promise((resolve, reject) => {
    if (window.JSZip) return resolve(window.JSZip);
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js";
    s.onload = () => resolve(window.JSZip);
    s.onerror = () => reject(new Error("Não consegui carregar o leitor de ZIP."));
    document.body.appendChild(s);
  });

  // Extrai as imagens de dentro de um arquivo .zip e devolve como File[].
  const extrairImagensDoZip = async (zipFile) => {
    const JSZip = await carregarJSZip();
    const zip = await JSZip.loadAsync(zipFile);
    const ehImagem = (nome) => /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(nome);
    const entradas = Object.values(zip.files).filter(f => !f.dir && ehImagem(f.name) && !f.name.startsWith("__MACOSX"));
    // ordena por nome (numérico) pra manter a sequência das fotos
    entradas.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
    const arquivos = [];
    for (const ent of entradas) {
      const blob = await ent.async("blob");
      const nomeLimpo = ent.name.split("/").pop();
      const tipo = /\.png$/i.test(nomeLimpo) ? "image/png" : /\.webp$/i.test(nomeLimpo) ? "image/webp" : "image/jpeg";
      arquivos.push(new File([blob], nomeLimpo, { type: tipo }));
    }
    return arquivos;
  };

  const addFotos = async (e) => {
    const selecionados = Array.from(e.target.files);
    if (!selecionados.length) return;
    e.target.value = "";
    const ehZip = (f) => /\.zip$/i.test(f.name) || /zip/i.test(f.type || "");
    const zips = selecionados.filter(ehZip);
    const imagensDiretas = selecionados.filter(f => !ehZip(f));
    let todas = [...imagensDiretas];
    if (zips.length) {
      setUploading(true);
      try {
        for (const z of zips) {
          const imgs = await extrairImagensDoZip(z);
          todas = todas.concat(imgs);
        }
      } catch (err) {
        alert("Erro ao ler o ZIP: " + err.message);
      }
      setUploading(false);
    }
    if (!todas.length) { alert("Nenhuma imagem encontrada."); return; }
    await uploadFiles(todas);
  };

  // ITEM 7: colar fotos com Ctrl+V (área de transferência) direto no cadastro.
  useEffect(() => {
    const onPaste = (e) => {
      const itens = Array.from(e.clipboardData?.items || []);
      const imgs = itens.filter(it => it.type && it.type.startsWith("image/")).map(it => it.getAsFile()).filter(Boolean);
      if (imgs.length) { e.preventDefault(); uploadFiles(imgs); }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const organizarFotosIA = async () => {
    const fotos = (form.fotos || []).filter(Boolean);
    if (fotos.length < 2) return;
    setOrganizando(true);
    try {
      const r = await fetch(BACKEND_URL + "/estoque/ordenar-fotos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fotos }),
      });
      const d = await r.json();
      if (d && d.ok && Array.isArray(d.fotos) && d.fotos.length === fotos.length) {
        sf("fotos", d.fotos);
      } else {
        alert((d && d.error) ? "Não consegui organizar as fotos: " + d.error : "Não consegui organizar as fotos agora. Tente novamente em instantes."); // (PEND-231) mostra o motivo
      }
    } catch (e) {
      alert("Erro ao organizar fotos: " + e.message);
    }
    setOrganizando(false);
  };

  const importarDrive = async () => {
    const link = urlDrive.trim();
    if (!link) return alert("Cole o link da pasta do Google Drive.");
    if (!link.includes("drive.google.com")) return alert("O link deve ser do Google Drive.");
    setImportandoDrive(true);
    try {
      const r = await fetch(BACKEND_URL + "/estoque/importar-drive", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + tokenSessaoSSO() },
        body: JSON.stringify({ url: link }),
      });
      const d = await r.json();
      if (d && d.ok && Array.isArray(d.fotos) && d.fotos.length) {
        setForm(p => ({ ...p, fotos: [...(p.fotos || []), ...d.fotos] }));
        setUrlDrive("");
        alert(`✅ ${d.total} foto(s) importada(s) do Drive!${d.erros ? ` (${d.erros} não importada(s))` : ""}`);
      } else {
        alert("Erro: " + (d && d.error ? d.error : "Não consegui importar as fotos."));
      }
    } catch (e) {
      alert("Erro ao importar: " + e.message);
    }
    setImportandoDrive(false);
  };

  const inp = (label, key, opts = {}) => (
    <div style={{ marginBottom: "1rem" }}>
      <label style={labelStyle}>{label}</label>
      <input type={opts.type || "text"} value={form[key] || ""} onChange={e => sf(key, e.target.value)} placeholder={opts.ph || ""} style={inputBase} />
    </div>
  );
  // (PEND-117, Luis 23/12) botões de − e + nos números (quartos, suítes, banheiros, vagas): soma ou tira 1, nunca abaixo de zero
  const inpConta = (label, key) => {
    const v = parseInt(form[key], 10); const atual = isNaN(v) ? 0 : v;
    const btn = { width: 34, flex: "0 0 34px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--bg-card)", color: "var(--text)", fontSize: 18, cursor: "pointer", padding: 0 };
    return (
      <div style={{ marginBottom: "1rem" }}>
        <label style={labelStyle}>{label}</label>
        <div style={{ display: "flex", gap: 4 }}>
          <button type="button" aria-label={"Diminuir " + label} style={btn} onClick={() => sf(key, String(Math.max(0, atual - 1)))}>−</button>
          <input type="number" value={form[key] || ""} onChange={e => sf(key, e.target.value)} style={{ ...inputBase, textAlign: "center", padding: "10px 4px" }} />
          <button type="button" aria-label={"Aumentar " + label} style={btn} onClick={() => sf(key, String(atual + 1))}>+</button>
        </div>
      </div>
    );
  };
  const inpTel = (label, key, intl, setIntl) => {
    const val = form[key] || "";
    const invalido = val.trim() !== "" && !telefoneValido(val, intl);
    const valido = val.trim() !== "" && telefoneValido(val, intl);
    const waLink = valido ? linkWhats(val, intl) : null;
    return (
      <div style={{ marginBottom: "1rem" }}>
        <label style={labelStyle}>
          {label}
          <label style={{ marginLeft: 12, fontSize: 11, fontWeight: 400, color: "var(--text-muted)", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4 }}>
            <input type="checkbox" checked={intl} onChange={() => { setIntl(n => !n); sf(key, ""); }} style={{ width: "auto", margin: 0 }} />
            Internacional
          </label>
        </label>
        <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <input type="tel" value={val}
            onChange={e => sf(key, intl ? e.target.value.replace(/[^\d+\s()-]/g, "") : formatTel(e.target.value))}
            placeholder={intl ? "+1 555 000 0000" : "(62) 9 9999-9999"}
            inputMode={intl ? "text" : "numeric"}
            style={{ ...inputBase, flex: 1, ...(invalido ? { borderColor: "#c0392b" } : {}) }} />
          {waLink && (
            <a href={waLink} target="_blank" rel="noreferrer"
              style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "9px 12px", background: "#25D366", color: "#fff", borderRadius: 8, fontSize: 13, fontWeight: 700, textDecoration: "none", whiteSpace: "nowrap", flexShrink: 0 }}>
              💬
            </a>
          )}
        </div>
        {invalido && <p style={{ margin: "4px 0 0", fontSize: 11, color: "#c0392b" }}>{intl ? "Número internacional inválido. Use o formato +código número." : "Número incompleto. Use fixo (10 dígitos) ou celular (11 dígitos com 9)."}</p>}
      </div>
    );
  };
  const tog = (label, key) => (
    <label style={togStyle}>
      <input type="checkbox" checked={!!form[key]} onChange={e => sf(key, e.target.checked)} style={cbStyle} />{label}
    </label>
  );
  // (PEND-117, Luis 23/12) IPTU por mês ou por ano: o cadastro guarda sempre o valor por mês; quem tem o anual digita o anual e o sistema divide por 12
  const inpIPTU = () => (
    <div style={{ marginBottom: "1rem" }}>
      <label style={labelStyle}>IPTU (R$)
        <select aria-label="IPTU por mês ou por ano" value={iptuAno ? "ano" : "mes"} onChange={e => { const ano = e.target.value === "ano"; setIptuAno(ano); setIptuAnual(ano && parseFloat(form.valorIPTU) ? String(Math.round(parseFloat(form.valorIPTU) * 12 * 100) / 100) : ""); }} style={{ ...inputBase, width: "auto", padding: "2px 6px", marginLeft: 8, fontSize: 12 }}>
          <option value="mes">por mês</option><option value="ano">por ano</option>
        </select>
      </label>
      {iptuAno
        ? <input type="number" value={iptuAnual} onChange={e => { setIptuAnual(e.target.value); const v = parseFloat(e.target.value); sf("valorIPTU", v > 0 ? String(Math.round(v / 12 * 100) / 100) : ""); }} placeholder="valor do ano" style={inputBase} />
        : <input type="number" value={form.valorIPTU || ""} onChange={e => sf("valorIPTU", e.target.value)} style={inputBase} />}
      {iptuAno && parseFloat(form.valorIPTU) > 0 && <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--text-soft)" }}>Fica no cadastro como {formatBRL(form.valorIPTU)}/mês</p>}
    </div>
  );
  // (Luis 12/12 23h) sim/não com a 3ª resposta: "Não informado" = a informação não existe (o atendente diz que vai verificar)
  const tri = (label, key) => (
    <label style={{ ...togStyle, gap: 6 }}>{label}
      <select value={form[key] === true ? "Sim" : form[key] === false ? "Não" : ""} onChange={e => sf(key, e.target.value === "Sim" ? true : e.target.value === "Não" ? false : null)} style={{ ...inputBase, width: "auto", padding: "4px 8px", fontSize: 13 }}>
        <option value="">Não informado</option><option value="Sim">Sim</option><option value="Não">Não</option>
      </select>
    </label>
  );
  const sel = (label, key, opts) => (
    <div style={{ marginBottom: "1rem" }}>
      <label style={labelStyle}>{label}</label>
      <select value={form[key] || (opts.includes("") ? "" : opts[0])} onChange={e => sf(key, e.target.value)} style={inputBase}>
        {opts.map(o => <option key={o} value={o}>{o === "" ? "Não informado" : o}</option>)}
      </select>
    </div>
  );

  const caixinhas = (campo, itens, colunas) => (
    <div style={{ display: "grid", gridTemplateColumns: colunas || "repeat(auto-fill, minmax(170px, 1fr))", gap: "6px 14px", marginBottom: 10 }}>
      {itens.map(it => (
        <label key={it} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, cursor: "pointer" }}>
          <input type="checkbox" checked={(form[campo] || []).includes(it)} onChange={() => alternarCarac(campo, it)} style={cbStyle} />{it}
        </label>
      ))}
    </div>
  );
  // "Outras": busca na lista fechada; o que for marcado vira etiqueta (toque tira)
  const outras = (campo, lista, idLista) => {
    const marcadas = (form[campo] || []).filter(x => lista.includes(x));
    return (
      <div style={{ marginBottom: 6 }}>
        <label style={labelStyle}>Outras características</label>
        <input list={idLista} placeholder="Digite e escolha (lista fechada)" style={{ ...inputBase, maxWidth: 360 }}
          onChange={e => { const v = e.target.value; if (lista.includes(v)) { if (!(form[campo] || []).includes(v)) alternarCarac(campo, v); e.target.value = ""; } }} />
        <datalist id={idLista}>{lista.map(x => <option key={x} value={x} />)}</datalist>
        {marcadas.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
            {marcadas.map(x => (
              <button type="button" key={x} onClick={() => alternarCarac(campo, x)}
                style={{ padding: "4px 10px", borderRadius: 999, border: "1px solid var(--primary)", background: "var(--primary-light)", color: "var(--primary)", fontSize: 12, cursor: "pointer" }}>{x} ×</button>
            ))}
          </div>
        )}
      </div>
    );
  };

  const section = (title, children) => (
    <div style={sectionBox}>
      <p style={{ margin: "0 0 16px", fontWeight: 600, fontSize: 12, color: "var(--primary)", letterSpacing: "0.06em", textTransform: "uppercase" }}>{title}</p>
      {children}
    </div>
  );

  // ── Publicação (status + onde aparece) ──────────────────────────────────
  // O campo "visibilidade" guarda 1 de 4 textos. Aqui traduzimos para 2 flags
  // simples (site / portais) que viram cards "ligados por padrão".
  const vis = form.visibilidade || "Site e portais";
  const noSite = vis !== "Ocultar do site" && vis !== "Ocultar de tudo";
  const noPortais = vis !== "Ocultar dos portais" && vis !== "Ocultar de tudo";
  const setVisibilidade = (site, portais) => {
    let v = "Site e portais";
    if (site && portais) v = "Site e portais";
    else if (site && !portais) v = "Ocultar dos portais";
    else if (!site && portais) v = "Ocultar do site";
    else v = "Ocultar de tudo";
    sf("visibilidade", v);
  };

  // Status disponíveis conforme a transação: Venda mostra "Vendido", Locação mostra "Alugado".
  const statusBotoes = (() => {
    const base = [
      ["✅ Disponível", "Disponível", "#059669"],
      ["⏳ Aguardando", "Aguardando finalização", "#0891b2"],
      ["⏸️ Reservado", "Reservado", "#d97706"],
    ];
    if (isVenda) base.push(["🏷️ Vendido", "Vendido", "#dc2626"]);
    if (isLocacao) base.push(["🔑 Alugado", "Alugado", "#7c3aed"]);
    base.push(["🚪 Finalizado pelo proprietário", "Finalizado pelo proprietário", "#6b7280"]);
    base.push(["🔒 Não divulgar", "Não divulgar", "#6d28d9"]);
    if (form.status === "Sem fotos") base.push(["📷 Sem fotos", "Sem fotos", "#475569"]);
    return base;
  })();
  const exigeCanal = form.status === "Vendido" || form.status === "Alugado";

  // Card "onde aparece" — verde quando ligado, cinza quando desligado.
  const cardAparece = (titulo, sub, ligado, onToggle) => (
    <button type="button" onClick={onToggle}
      style={{ flex: "1 1 150px", textAlign: "left", padding: "12px 14px", borderRadius: 10, cursor: "pointer",
        border: `2px solid ${ligado ? "#059669" : "#d1d5db"}`,
        background: ligado ? "rgba(5,150,105,0.08)" : "var(--bg-muted)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <span style={{ fontSize: 14, fontWeight: 600, color: ligado ? "#059669" : "var(--text-muted)" }}>{titulo}</span>
        <span style={{ fontSize: 13, fontWeight: 700, color: ligado ? "#059669" : "#9ca3af" }}>{ligado ? "ON" : "OFF"}</span>
      </div>
      <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 4, lineHeight: 1.4 }}>{sub}</div>
    </button>
  );

  // Bloco de publicação no rodapé (sempre visível, inclusive na edição).
  const blocoPublicacao = () => (
    <div style={{ ...sectionBox, marginBottom: "1.5rem", border: "1px solid var(--primary)", background: "var(--primary-light)" }}>
      <p style={{ margin: "0 0 4px", fontWeight: 600, fontSize: 16, color: "var(--primary-dark)" }}>Publicação</p>
      <p style={{ margin: "0 0 14px", fontSize: 12.5, color: "var(--text-soft)" }}>Defina a situação do imóvel e onde ele deve aparecer.</p>

      <label style={labelStyle}>Situação</label>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 18 }}>
        {statusBotoes.map(([rotulo, valor, cor]) => {
          const ativo = form.status === valor;
          return (
            <button key={valor} type="button" onClick={() => sf("status", valor)}
              style={{ padding: "8px 16px", borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: "pointer",
                border: `1.5px solid ${ativo ? cor : "#d1d5db"}`,
                background: ativo ? cor : "transparent",
                color: ativo ? "#fff" : "var(--text-muted)" }}>
              {rotulo}
            </button>
          );
        })}
      </div>

      {exigeCanal && (
        <div style={{ marginBottom: 18, padding: "12px 14px", borderRadius: 10, border: "1px solid var(--primary)", background: "var(--bg-card)" }}>
          <label style={{ ...labelStyle, fontWeight: 600 }}>Por qual canal o imóvel foi {form.status === "Vendido" ? "vendido" : "alugado"}? *</label>
          <select value={form.canalVenda || ""} onChange={e => sf("canalVenda", e.target.value)} style={inputBase}>
            <option value="">Selecione o canal...</option>
            {CANAIS_VENDA.map(cv => <option key={cv} value={cv}>{cv}</option>)}
          </select>
          <p style={{ margin: "4px 0 0", fontSize: 11, color: "var(--text-muted)" }}>Registra de onde veio o cliente que fechou o negócio.</p>
        </div>
      )}

      <label style={labelStyle}>Onde este imóvel aparece <span style={{ fontSize: 11, color: "var(--text-muted)" }}>(clique para ligar/desligar)</span></label>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 18 }}>
        {cardAparece("🌐 Site", "Site inerente.com.br", noSite, () => setVisibilidade(!noSite, noPortais))}
        {cardAparece("🏢 Portais", "Canal Pro, Chaves, ZAP, Viva, OLX", noPortais, () => setVisibilidade(noSite, !noPortais))}
        {cardAparece("📱 Divulgação automática", "Grupos de WhatsApp e Instagram", !form.foraRodizio, () => sf("foraRodizio", !form.foraRodizio))}
      </div>

      <div style={{ borderTop: "1px solid var(--border-soft)", paddingTop: 14 }}>
        <label style={labelStyle}>Código do imóvel</label>
        <input
          value={form.codigo || ""}
          onChange={e => sf("codigo", e.target.value)}
          placeholder={form.bairro ? `Em branco gera: ${gerarCodigoImovel(form.bairro, imoveis, id)}` : "Em branco gera automaticamente pelo bairro"}
          style={inputBase} />
        <p style={{ margin: "4px 0 0", fontSize: 11, color: "var(--text-muted)" }}>
          Deixe <b>em branco</b> para gerar automaticamente pelo bairro ao salvar (nunca repete). Ou digite um código manual.
        </p>
      </div>
    </div>
  );

  // Ao clicar em Salvar, decide o fluxo conforme a situação atual do imóvel.
  const onClickSalvar = () => {
    // Canal é obrigatório quando o imóvel foi vendido/alugado.
    if ((form.status === "Vendido" || form.status === "Alugado") && !(form.canalVenda || "").trim()) {
      alert("Selecione por qual canal o imóvel foi " + (form.status === "Vendido" ? "vendido" : "alugado") + ".");
      return;
    }
    if (form.status === "Aguardando finalização") { setModalPublicar(true); return; }
    if (form.status === "Disponível") { setModalConfirmar(true); return; }
    // Vendido / Reservado / Alugado: salva direto (não vão pros portais).
    save();
  };

  // Janela de publicação (só no cadastro novo) — atalho da primeira decisão.
  const modalPublicacao = () => {
    const publicarAgora = () => { setModalPublicar(false); save({ status: "Disponível" }); };
    const deixarAguardando = () => { setModalPublicar(false); save({ status: "Aguardando finalização" }); };
    return (
      <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: 16 }}>
        <div style={{ background: "var(--bg-card)", borderRadius: 14, padding: "24px 22px", maxWidth: 440, width: "100%", boxShadow: "0 10px 40px rgba(0,0,0,0.25)" }}>
          <h3 style={{ margin: "0 0 6px", fontSize: 18, color: "var(--primary-dark)" }}>Publicar este imóvel?</h3>
          <p style={{ margin: "0 0 18px", fontSize: 13.5, color: "var(--text-soft)", lineHeight: 1.5 }}>
            Você pode publicar agora (fica <b>Disponível</b> e aparece nos canais ligados) ou deixar <b>Aguardando</b> para revisar depois.
          </p>

          <div style={{ marginBottom: 18 }}>
            <label style={labelStyle}>Onde vai aparecer</label>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              {cardAparece("🌐 Site", "Site inerente.com.br", noSite, () => setVisibilidade(!noSite, noPortais))}
              {cardAparece("🏢 Portais", "Canal Pro, ZAP, Viva, OLX", noPortais, () => setVisibilidade(noSite, !noPortais))}
              {cardAparece("📱 Divulgação", "WhatsApp e Instagram", !form.foraRodizio, () => sf("foraRodizio", !form.foraRodizio))}
            </div>
          </div>

          <div style={{ display: "flex", gap: 10, flexDirection: "column" }}>
            <button onClick={publicarAgora} disabled={saving || uploading}
              style={{ ...btnPrimary, padding: "12px 0", fontSize: 15, fontWeight: 600 }}>
              {saving ? "Salvando..." : "✅ Publicar agora"}
            </button>
            <button onClick={deixarAguardando} disabled={saving || uploading}
              style={{ padding: "11px 0", borderRadius: 8, border: "1px solid var(--border-soft)", background: "var(--bg-card)", color: "var(--text)", cursor: "pointer", fontSize: 14 }}>
              ⏳ Deixar aguardando (não publicar ainda)
            </button>
            <button onClick={() => setModalPublicar(false)} disabled={saving || uploading}
              style={{ padding: "8px 0", border: "none", background: "none", color: "var(--text-muted)", cursor: "pointer", fontSize: 13 }}>
              Voltar e revisar
            </button>
          </div>
        </div>
      </div>
    );
  };

  // Modal de confirmação ao salvar um imóvel que JÁ está ativo (Disponível).
  // Evita republicar/manter ativo sem querer.
  const modalConfirmacao = () => (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: 16 }}>
      <div style={{ background: "var(--bg-card)", borderRadius: 14, padding: "24px 22px", maxWidth: 440, width: "100%", boxShadow: "0 10px 40px rgba(0,0,0,0.25)" }}>
        <h3 style={{ margin: "0 0 6px", fontSize: 18, color: "var(--primary-dark)" }}>Este imóvel está ATIVO</h3>
        <p style={{ margin: "0 0 18px", fontSize: 13.5, color: "var(--text-soft)", lineHeight: 1.5 }}>
          Ao salvar, ele continua <b>Disponível</b> e será publicado nos canais ligados (site e portais). Confirma que é para mantê-lo ativo?
        </p>
        <div style={{ display: "flex", gap: 10, flexDirection: "column" }}>
          <button onClick={() => { setModalConfirmar(false); save(); }} disabled={saving || uploading}
            style={{ ...btnPrimary, padding: "12px 0", fontSize: 15, fontWeight: 600 }}>
            {saving ? "Salvando..." : "✅ Sim, manter ativo e salvar"}
          </button>
          <button onClick={() => { setModalConfirmar(false); sf("status", "Aguardando finalização"); }} disabled={saving || uploading}
            style={{ padding: "11px 0", borderRadius: 8, border: "1px solid var(--border-soft)", background: "var(--bg-card)", color: "var(--text)", cursor: "pointer", fontSize: 14 }}>
            ⏳ Não, mudar para Aguardando
          </button>
          <button onClick={() => setModalConfirmar(false)} disabled={saving || uploading}
            style={{ padding: "8px 0", border: "none", background: "none", color: "var(--text-muted)", cursor: "pointer", fontSize: 13 }}>
            Voltar e revisar
          </button>
        </div>
      </div>
    </div>
  );

  // ─── DIVISÃO DE COMISSÃO (captação): quem pode editar cada fatia ───
  const meuEmailAtual = (usuarioSSO() || "").toLowerCase();
  const meuCpfAtual = cpfSSO();
  const _soDig = s => String(s || "").replace(/\D/g, "");
  const ehAlcadaSuperior = ehDiretorEfetivo(isAdmin) || perfilSSO() === "gerente";
  // Posso editar/remover a fatia deste captador?
  // - Interno: só o próprio dono (CPF ou email bate) ou alçada superior.
  // - Externo: só o representante (quem cadastrou) ou alçada superior.
  const podeEditarFatia = (cap) => {
    if (ehAlcadaSuperior) return true;
    if (cap.tipo === "externo") return !!meuEmailAtual && String(cap.representante || "").toLowerCase() === meuEmailAtual;
    if (meuCpfAtual && cap.cpf && _soDig(cap.cpf) === meuCpfAtual) return true;
    return !!meuEmailAtual && String(cap.email || "").toLowerCase() === meuEmailAtual;
  };
  const somaPct = (form.captadores_detalhes || []).reduce((s, c) => s + (Number(c.pct) || 0), 0);

  // ─── PODER DE EDIÇÃO (posse do cadastro) ───
  // O dono da edição é identificado por CPF (chave única); o captadorEmail fica de reserva.
  // Só um captador INTERNO pode ser dono (externo não tem login).
  const donoEdicaoCpf = _soDig(form.captadorCpf);
  const donoEdicaoEmail = String(form.captadorEmail || "").toLowerCase();
  const souDonoEdicao = (!!meuCpfAtual && meuCpfAtual === donoEdicaoCpf) || (!!meuEmailAtual && meuEmailAtual === donoEdicaoEmail && !donoEdicaoCpf);
  const podeTransferirEdicao = souDonoEdicao || ehAlcadaSuperior;
  // Resolve CPF/e-mail de um captador interno mesmo quando o registro do imóvel veio
  // sem esses dados (imóveis vindos do CRM): busca no Cadastro de Pessoas pelo id.
  const dadosDoCap = (cap) => {
    let cpf = _soDig(cap.cpf);
    let email = String(cap.email || "").toLowerCase();
    if ((!cpf || !email) && cap.id) {
      const info = listaCaptadores.find(c => c.id === cap.id);
      if (info) {
        if (!cpf) cpf = _soDig(info.cpf);
        if (!email) email = String(info.email || "").toLowerCase();
      }
    }
    return { cpf, email };
  };
  const ehDonoEdicao = (cap) => {
    const { cpf, email } = dadosDoCap(cap);
    if (donoEdicaoCpf) return !!cpf && cpf === donoEdicaoCpf;
    return !!email && email === donoEdicaoEmail;
  };
  const definirDonoEdicao = (cap) => {
    if (!podeTransferirEdicao) return;
    if (cap.tipo !== "interno") return;
    const { cpf, email } = dadosDoCap(cap);
    if (!cpf && !email) {
      alert("Este captador não tem CPF nem e-mail no Cadastro de Pessoas, então não pode ser o dono da edição. Cadastre o CPF dele primeiro.");
      return;
    }
    setForm(p => {
      const det = (p.captadores_detalhes || []).map(c =>
        (c.tipo === "interno" && c.id === cap.id) ? { ...c, cpf: cpf || c.cpf || "", email: email || c.email || "" } : c
      );
      return { ...p, captadores_detalhes: det, captadorCpf: cpf || "", captadorEmail: email || "" };
    });
  };

  return (
    <div style={{ minHeight: "100vh", background: "var(--bg)" }}>
      <style>{`
        @media (max-width:1024px){.previa-col{position:static !important;flex-basis:100% !important;}}
        .form-apple-nav { position: sticky; top: 0; z-index: 100; background: rgba(255,255,255,0.85); backdrop-filter: saturate(180%) blur(20px); -webkit-backdrop-filter: saturate(180%) blur(20px); border-bottom: 1px solid var(--border); }
        .form-apple-nav-inner { max-width: 1100px; margin: 0 auto; height: 54px; padding: 0 20px; display: flex; align-items: center; gap: 14px; }
      `}</style>

      <nav className="form-apple-nav">
        <div className="form-apple-nav-inner">
          <div style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }} onClick={() => navigate("/admin")}>
            <img src={LOGO_URL} alt="Inerente" style={{ height: 24 }} />
            <b style={{ fontSize: 16, fontWeight: 600, color: "var(--primary-dark)" }}>Inerente</b>
          </div>
        </div>
      </nav>

      <div style={{ maxWidth: 1100, margin: "0 auto", padding: "22px 20px 60px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: "1.25rem" }}>
        <button onClick={() => navigate(-1)} style={backBtn}>{"←"} Voltar</button>
        <h2 style={{ margin: 0, fontSize: 24, fontWeight: 600, letterSpacing: "-0.02em", color: "var(--text)" }}>
          {id ? "Editar imóvel" : "Novo imóvel"}
        </h2>
      </div>

      {id && !hydrated && (
        <p style={{ textAlign: "center", color: "var(--text-muted)", padding: "2rem 0" }}>Carregando dados do imóvel...</p>
      )}
      {id && hydrated && Array.isArray(form.pendenciasAnunciador) && form.pendenciasAnunciador.length > 0 && (
        <div style={{ background: "#fffbeb", border: "1px solid #fcd34d", borderRadius: 12, padding: "14px 16px", marginBottom: 18 }}>
          <b style={{ fontSize: 14, color: "#92400e" }}>🗂️ Pendências do Divulgador ({form.pendenciasAnunciador.length})</b>
          <ul style={{ margin: "8px 0 0", paddingLeft: 20, fontSize: 13.5, color: "#78350f", lineHeight: 1.6 }}>
            {form.pendenciasAnunciador.map((p, i) => <li key={i}>{String(p)}</li>)}
          </ul>
          {form.anunciadorConferidoEm && (
            <div style={{ marginTop: 6, fontSize: 12, color: "#a16207" }}>Conferido em {new Date(form.anunciadorConferidoEm).toLocaleString("pt-BR")} — a lista se atualiza sozinha depois que você completar.</div>
          )}
        </div>
      )}
      {(!id || hydrated) && (<div style={{ display: "flex", gap: 24, alignItems: "flex-start", flexWrap: "wrap" }}>
      <div style={{ flex: "1 1 600px", minWidth: 0 }}>


      {section("Informações gerais", <>
        <div style={{ marginBottom: 16, padding: 14, borderRadius: 10, border: "1px solid var(--primary)", background: "var(--primary-light)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
            <strong style={{ color: "var(--primary)", fontSize: 14 }}>✨ Cadastro rápido com IA</strong>
            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>Cole o anúncio (OLX, WhatsApp) ou dite por voz — a IA preenche os campos.</span>
          </div>
          <textarea
            value={iaTexto}
            onChange={e => setIaTexto(e.target.value)}
            placeholder="Cole aqui a descrição/anúncio do imóvel, ou clique no 🎤 e fale..."
            rows={4}
            style={{ ...inputBase, width: "100%", boxSizing: "border-box", fontSize: 13, resize: "vertical" }}
            disabled={iaProcessando}
          />
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            <button type="button" onClick={alternarDitado} disabled={iaProcessando}
              style={{ padding: "9px 16px", borderRadius: 8, border: ditando ? "1px solid #dc2626" : "1px solid var(--border-soft)", background: ditando ? "rgba(220,38,38,0.12)" : "var(--bg-input)", color: ditando ? "#dc2626" : "var(--text)", cursor: "pointer", fontSize: 13, fontWeight: 600 }}>
              {ditando ? "⏺ Gravando... (clique para parar)" : "🎤 Ditar por voz"}
            </button>
            <button type="button" onClick={organizarCadastroIA} disabled={iaProcessando || !iaTexto.trim()}
              style={{ padding: "9px 18px", borderRadius: 8, border: "1px solid var(--primary)", background: (iaProcessando || !iaTexto.trim()) ? "var(--bg-muted)" : "var(--primary)", color: (iaProcessando || !iaTexto.trim()) ? "var(--text-muted)" : "#fff", cursor: (iaProcessando || !iaTexto.trim()) ? "default" : "pointer", fontSize: 13, fontWeight: 600 }}>
              {iaProcessando ? "Organizando..." : "✨ Preencher com IA"}
            </button>
            {iaTexto && !iaProcessando && (
              <button type="button" onClick={() => setIaTexto("")}
                style={{ padding: "9px 14px", borderRadius: 8, border: "1px solid var(--border-soft)", background: "var(--bg-input)", color: "var(--text-muted)", cursor: "pointer", fontSize: 13 }}>
                Limpar
              </button>
            )}
          </div>
          {ditando && <p style={{ margin: "8px 0 0", fontSize: 11, color: "#dc2626" }}>🔴 Ouvindo... fale o anúncio do imóvel. O texto aparece no campo acima.</p>}
        </div>
        {inp("Título *", "titulo", { ph: "Ex: Casa 3 quartos Setor Sul" })}


        <div style={grid2}>
          <div style={{ marginBottom: "1rem" }}>
            <label style={labelStyle}>Tipo de imóvel</label>
            <select value={form.tipo || tipos[0]?.nome} onChange={e => sf("tipo", e.target.value)} style={{ ...inputBase }}>
              {[...tipos].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")).map(t => <option key={t.nome}>{t.nome}</option>)}
            </select>
          </div>
          {sel("Tipo de transação", "transacao", TRANSACOES)}
          {sel("Estado do imóvel", "estadoImovel", ESTADOS_IMOVEL)}
        </div>

        {(!isLote || isRural) && inp("Metragem de construção (m²)", "metragem", { type: "number" })}
        {inp("Metragem total do terreno (m²)", "metragemTotal", { type: "number" })}
        {temCondominio && inp("Nome do condomínio", "nomeCondominio")}
      </>)}

      {(isConstrucao || isRural) && section("Detalhes da construção", <>
        {categoriasDoTipo.length > 0 && sel("Categoria", "categoria", ["", ...categoriasDoTipo])}
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${temAndar ? 5 : 4}, minmax(0, 1fr))`, gap: 10 }}>
          {inpConta("Quartos", "quartos")}
          {inpConta("Suítes", "suites")}
          {inpConta("Banheiros", "banheiros")}
          {inpConta("Vagas", "garagens")}
          {temAndar && inp("Andar", "andar", { type: "number" })}
        </div>
        {(form.quartos || form.banheiros || form.garagens || form.metragem) && (
          <p style={{ margin: "-6px 0 12px", fontSize: 12, color: "var(--text-soft)" }}>No anúncio: {[form.quartos && `${form.quartos} quarto${Number(form.quartos) > 1 ? "s" : ""}${form.suites ? ` (${form.suites} suíte${Number(form.suites) > 1 ? "s" : ""})` : ""}`, form.banheiros && `${form.banheiros} banheiro${Number(form.banheiros) > 1 ? "s" : ""}`, form.garagens && `${form.garagens} vaga${Number(form.garagens) > 1 ? "s" : ""}`, form.metragem && `${form.metragem} m²`].filter(Boolean).join(" · ")}</p>
        )}
        <div style={grid2}>
          {sel("Mobília", "mobilia", ["", "Não mobiliado", "Somente armários", "Semimobiliado", "Mobiliado"].concat(form.mobilia === "Sem mobília" ? ["Sem mobília"] : []))}
          {sel("Aceita pet", "aceitaPet", ["Sim", "Não"])}
        </div>
        <p style={{ margin: "-8px 0 6px", fontSize: 12, color: "var(--text-soft)" }}>Mobiliado = móveis e eletrodomésticos, pronto pra morar. Semimobiliado = alguns móveis soltos. Somente armários = só os armários fixos (armário não é mobília). Pet: padrão é Sim; só "Não" se o dono disser que não aceita.</p>
        {sel("Posição do sol", "posicaoSol", ["", "Nascente", "Poente"])}
        <p style={{ margin: "-8px 0 6px", fontSize: 12, color: "var(--text-soft)" }}>Só quando o anúncio ou o dono disser (sol da manhã = nascente, sol da tarde = poente). Não precisa perguntar ao dono. Vazio = não sabemos.</p>
      </>)}

      {(isLote || isRural) && section("Detalhes do terreno", <>
        <div style={grid2}>
          {sel("Declive", "declive", ["", "Plano", "Lateral", "Fundo", "Frente"])}
          {sel("Face (frente para)", "face", ["", ...((carac && carac.terreno && carac.terreno.face) || ["Norte", "Sul", "Leste", "Oeste"])])}
        </div>
        {sel("Solo", "solo", ["", ...((carac && carac.terreno && carac.terreno.solo) || ["Arenoso", "Argiloso"])])}
        <div style={{ display: "flex", gap: 24, flexWrap: "wrap", marginBottom: 8 }}>{tri("Asfalto", "asfalto")}{tri("Água", "agua")}{tri("Esgoto", "esgoto")}{tri("Energia", "energia")}{tri("Gás encanado", "gasEncanado")}</div>
        <div style={{ display: "flex", gap: 24, flexWrap: "wrap", marginBottom: 8 }}>{tri("Muro", "muro")}{tri("Esquina", "esquina")}{tog("Retangular", "retangular")}</div>
        {form.retangular
          ? <div style={grid2}>{inp("Frente (m)", "frente", { type: "number" })}{inp("Laterais (m)", "laterais", { type: "number" })}</div>
          : inp("Medidas", "medidas", { ph: "Ex: 15x30 irregular" })}
      </>)}

      {section("Localização", <>
        <div style={{ marginBottom: "1rem" }}>
          <label style={labelStyle}>CEP</label>
          <input value={form.cep || ""} onChange={e => {
            sf("cep", e.target.value);
            buscarCEP(e.target.value, (data) => {
              const enderecoCEP = [data.logradouro, data.complemento].filter(Boolean).join(", ");
              // Endereço já preenchido e o CEP traz outro? Pergunta antes de sobrescrever.
              const jaTem = (form.endereco || "").trim();
              const usarDoCEP = !jaTem || !enderecoCEP || enderecoCEP === jaTem
                ? true
                : window.confirm("O endereço já está preenchido:\n\n" + jaTem + "\n\nO CEP informado aponta para:\n\n" + enderecoCEP + "\n\nQuer substituir pelo endereço do CEP?");
              const cidade = data.localidade || form.cidade;
              const bairro = data.bairro || form.bairro;
              const estado = data.uf || form.estado;
              const endereco = usarDoCEP ? (enderecoCEP || form.endereco) : form.endereco;
              setForm(p => ({ ...p, endereco, bairro, cidade, estado }));
              geocodingSilencioso(cidade, bairro, estado, endereco, e.target.value);
            });
          }} placeholder="Ex: 74000000" maxLength={8} style={inputBase} />
          <p style={{ margin: "4px 0 0", fontSize: 11, color: "var(--text-muted)" }}>Digite o CEP (somente números) para preencher automaticamente.</p>
        </div>
        <div style={grid2}>
          <div style={{ marginBottom: "1rem" }}>
            <label style={labelStyle}>Cidade</label>
            <input value={form.cidade || ""} onChange={e => {
              sf("cidade", e.target.value);
              geocodingSilencioso(e.target.value, form.bairro, form.estado, form.endereco, form.cep);
            }} placeholder="Ex: Goiânia" style={inputBase} />
          </div>
          <div style={{ marginBottom: "1rem" }}>
            <label style={labelStyle}>Estado (UF)</label>
            <input value={form.estado || ""} onChange={e => sf("estado", e.target.value.toUpperCase().slice(0, 2))}
              placeholder="GO" maxLength={2} style={inputBase} />
          </div>
        </div>
        <div style={{ marginBottom: "1rem" }}>
          <label style={labelStyle}>Bairro</label>
          <input value={form.bairro || ""} onChange={e => {
            sf("bairro", e.target.value);
            geocodingSilencioso(form.cidade, e.target.value, form.estado, form.endereco, form.cep);
          }} placeholder="Ex: Setor Sul" style={inputBase} />
        </div>
        <div style={{ marginBottom: "1rem" }}>
          <label style={labelStyle}>Endereço (visível só para admin)</label>
          <input value={form.endereco || ""} onChange={e => {
            sf("endereco", e.target.value);
            geocodarEnderecoDebounced(e.target.value, form.cidade, form.bairro, form.estado, form.cep);
          }} placeholder="Ex: Rua das Flores, 123" style={inputBase} />
          <p style={{ margin: "4px 0 0", fontSize: 11, color: "var(--text-muted)" }}>O mapa se posiciona automaticamente ao preencher o endereço. Se o pino ficar errado, arraste-o à mão.</p>
        </div>
        {/* (Luis 29/12 08h48, PEND-227) número das vagas de garagem: interno, só aparece no cadastro dentro do sistema (nunca anúncio, site, portais ou atendente) */}
        <div style={{ marginBottom: "1rem" }}>
          <label style={labelStyle}>Número das vagas de garagem (visível só para admin)</label>
          <input value={form.vagasNumeros || ""} onChange={e => sf("vagasNumeros", e.target.value)}
            placeholder="Ex: vagas 45 e 46 (subsolo 1)" style={inputBase} />
        </div>

        {/* Mapa interativo — arraste o pino para marcar o local exato */}
        <div style={{ marginBottom: "1rem", padding: "12px 14px", background: form.coordManual ? "var(--primary-light)" : "var(--bg-muted)", borderRadius: 10, border: `1px solid ${form.coordManual ? "var(--primary)" : "var(--border-soft)"}` }}>
          <label style={labelStyle}>📍 Localização no mapa</label>
          <MapaPino
            latitude={form.latitude}
            longitude={form.longitude}
            enderecoBusca={[form.endereco, form.bairro, form.cidade, form.estado, form.cep].filter(Boolean).join(", ")}
            onChange={(lat, lon) => setForm(p => ({ ...p, latitude: String(lat), longitude: String(lon), coordManual: true }))}
          />
          {/* (Luis 13/12 00h06) link do ponto sempre à mão: copiar e mandar pra alguém, ou abrir no Google Maps */}
          {[parseFloat(form.latitude) && parseFloat(form.longitude) ? ["Ponto marcado", `https://www.google.com/maps/search/?api=1&query=${form.latitude},${form.longitude}`] : null, form.mapsLink ? ["Link que o dono mandou", form.mapsLink] : null].filter(Boolean).map(([rot, url]) => (
            <div key={rot} style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
              <span style={{ fontSize: 12, color: "var(--text-soft)" }}>{rot}:</span>
              <input readOnly value={url} onFocus={e => e.target.select()} style={{ ...inputBase, flex: 1, minWidth: 180, fontSize: 12, padding: "4px 8px" }} />
              <button type="button" onClick={() => { try { navigator.clipboard.writeText(url); } catch (e) { } }} style={{ fontSize: 12, padding: "4px 10px", cursor: "pointer" }}>Copiar link</button>
              <a href={url} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>Abrir no Google Maps</a>
            </div>
          ))}
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, marginTop: 10, cursor: "pointer", color: "var(--text-soft)" }}>
            <input type="checkbox" checked={!!form.coordManual}
              onChange={e => setForm(p => ({ ...p, coordManual: e.target.checked }))}
              style={{ width: 14, height: 14, accentColor: "var(--primary)" }} />
            Coordenada ajustada à mão (trava o geocoder — não recalcula ao salvar)
          </label>
        </div>
      </>)}

      {(isConstrucao || isRural) && carac && section("Características do imóvel", <>
        {caixinhas("caracImovel", carac.imovel || [])}
        {outras("caracImovel", carac.imovelOutras || [], "lista-carac-imovel")}
      </>)}

      {(temCondominio || isConstrucao) && carac && section(temCondominio ? "Condomínio" : "Lazer e segurança", <>
        {isConstrucao && temCondominio && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 10 }}>
            {inp("Andares do prédio", "predioAndares", { type: "number" })}
            {inp("Unidades por andar", "predioUnidadesAndar", { type: "number" })}
            {inp("Torres", "predioTorres", { type: "number" })}
            {inp("Ano de construção", "predioAno", { type: "number" })}
          </div>
        )}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 16 }}>
          {Object.entries(carac.condominio || {}).map(([grupo, itens]) => (
            <div key={grupo}>
              <p style={{ margin: "0 0 6px", fontSize: 12, fontWeight: 600, color: "var(--text-soft)" }}>{grupo}</p>
              {caixinhas("caracCondominio", itens, "1fr")}
            </div>
          ))}
        </div>
        {outras("caracCondominio", carac.condominioOutras || [], "lista-carac-condominio")}
        <p style={{ margin: "0 0 6px", fontSize: 12, color: "var(--text-soft)" }}>Nada marcado = não sabemos (o atendente diz que vai confirmar).</p>
      </>)}

      {section(isLocacao ? "Valores da locação" : "Valores e condições comerciais", <>
        {isVenda && (
          <div style={{ marginBottom: 8, padding: 10, border: "1px dashed var(--border)", borderRadius: 8 }}>
            <p style={{ margin: "0 0 6px", fontSize: 12, color: "var(--text-soft)" }}>Interno (nunca no anúncio nem pro atendente): só quando o dono falar quanto quer receber limpo.</p>
            {/* (Luis 13/12 00h27) "valor do proprietário" é do sistema (confirmação do mês): não aparece na tela */}
            {inp("Dono quer na mão (R$)", "valorNaMao", { type: "number" })}
            {parseFloat(form.valorNaMao) > 0 && <p style={{ margin: "0", fontSize: 13, color: "var(--primary)" }}>Mínimo com comissão: {formatBRL(form._agio ? Math.ceil(((parseFloat(form.valorNaMao) + 0.05 * (parseFloat(form.agioSaldoDevedor) || 0)) / 0.95) / 1000) * 1000 : Math.ceil((parseFloat(form.valorNaMao) / 0.95) / 1000) * 1000)}</p>}
          </div>
        )}
        {isVenda && (<>
          <div style={grid2}>
            {inp("Preço de venda (R$)", "preco", { type: "number", ph: "Ex: 350000" })}
            {inp("Valor de avaliação (R$)", "valorAvaliacao", { type: "number" })}
            {inp("Valor de entrada (R$)", "valorEntrada", { type: "number" })}
            {inpIPTU()}
            {temCondominio && inp("Valor do condomínio (R$)", "valorCondominio", { type: "number" })}
          </div>
          <div style={{ display: "flex", gap: 18, flexWrap: "wrap", margin: "-6px 0 10px" }}>
            {tog("IPTU isento", "iptuIsento")}
            {temCondominio && tog("Condomínio isento", "condominioIsento")}
          </div>
        </>)}
        {isLocacao && (<>
          <div style={grid2}>
            {inp("Aluguel (R$)", "valorAluguel", { type: "number" })}
            {inp("Condomínio (R$)", "valorCondominio", { type: "number" })}
            {inpIPTU()}
          </div>
          <div style={{ display: "flex", gap: 18, flexWrap: "wrap", margin: "2px 0 6px" }}>
            {tri("Condomínio incluso no aluguel", "condominioIncluso")}
            {tri("IPTU incluso no aluguel", "iptuIncluso")}
            {tog("Condomínio isento", "condominioIsento")}
            {tog("IPTU isento", "iptuIsento")}
          </div>
          {(form.condominioIncluso || form.iptuIncluso) && (
            <p style={{ margin: "0 0 6px", fontSize: 12.5, color: "var(--text-soft)" }}>
              Com algo incluso, o "Aluguel" é o valor cheio que o inquilino paga (ex.: 6.500). Pros portais vai separado: aluguel {formatBRL(aluguelSemInclusos(form))} + o que está incluso.
            </p>
          )}
          <p style={{ margin: "4px 0 12px", fontSize: 14, color: "var(--primary)", fontWeight: 500 }}>Total: {formatBRL(valorFinalLoc()) || "—"}</p>
          {!isLote && (<>
            <label style={labelStyle}>Garantias que o proprietário aceita</label>
            <div style={{ display: "flex", gap: 18, flexWrap: "wrap", margin: "2px 0 8px" }}>
              {GARANTIAS.map(g => (
                <label key={g} style={togStyle}>
                  <input type="checkbox" checked={(form.garantias || []).includes(g)} onChange={e => { const atual = (form.garantias || []).filter(x => x !== g); const nao = g === "Não exige garantia"; sf("garantias", e.target.checked ? (nao ? [g] : [...atual.filter(x => x !== "Não exige garantia"), g]) : atual); sf("garantiaPadrao", false); }} style={cbStyle} />{g}
                </label>
              ))}
            </div>
            <div style={grid2}>
              {(form.garantias || []).includes("Caução") && inp("Quantos aluguéis de caução (não vai pro anúncio)", "garantiaCaucoes", { type: "number" })}
              {inp("Condição da garantia (opcional)", "garantiaObs", { ph: "Ex: fiador com imóvel quitado em Goiânia" })}
              {inp("Contrato mínimo (meses)", "contratoMinimo", { type: "number", ph: "12" })}
              {sel("Primeiro aluguel", "primeiroAluguel", ["No ato, junto com o caução", "30 dias depois da entrada"])}
            </div>
            {(form.garantiaPadrao || form.contratoPadrao) && <p style={{ margin: "-4px 0 8px", fontSize: 12, color: "var(--text-soft)" }}>{[form.garantiaPadrao && "garantia", form.contratoPadrao && "contrato mínimo"].filter(Boolean).join(" e ")}: padrão da casa (o dono não informou).</p>}
            <div style={{ display: "flex", gap: 18, flexWrap: "wrap", margin: "2px 0 6px" }}>{tri("Também aluga mobiliado", "alugaMobiliado")}</div>
            {form.alugaMobiliado && inp("Aluguel mobiliado (R$) — não vai pro anúncio; o atendente fala se o cliente perguntar", "aluguelMobiliado", { type: "number" })}
          </>)}
        </>)}

        {!isLocacao && (<>
          <div style={{ borderTop: "1px solid var(--border-soft)", margin: "14px 0 12px" }} />
          <label style={{ ...labelStyle, fontWeight: 600 }}>Condições comerciais</label>
          {CONDICOES.map(c => (
            <div key={c}>
              <label style={togStyle}>
                {c === "À vista"
                  ? <><input type="checkbox" checked={form.condicoes?.includes(c) || false} onChange={() => toggleCondicao(c)} style={cbStyle} />{c}</>
                  : <>{c === "Financiamento" ? "Aceita financiamento" : "Aceita permuta"}
                    <select value={form.condicoes?.includes(c) ? "Sim" : form[c === "Financiamento" ? "naoFinanciamento" : "naoPermuta"] ? "Não" : ""}
                      onChange={e => { const v = e.target.value, k = c === "Financiamento" ? "naoFinanciamento" : "naoPermuta", tem = form.condicoes?.includes(c); if ((v === "Sim") !== !!tem) toggleCondicao(c); sf(k, v === "Não"); }}
                      style={{ ...inputBase, width: "auto", padding: "4px 8px", fontSize: 13, marginLeft: 6 }}>
                      <option value="">Não informado</option><option value="Sim">Sim</option><option value="Não">Não</option>
                    </select></>}
              </label>
              {c === "Permuta" && form.condicoes?.includes("Permuta") && (
                <input value={form.permuta || ""} onChange={e => sf("permuta", e.target.value)} placeholder="Descreva o que aceita em permuta..."
                  style={{ ...inputBase, fontSize: 13, marginBottom: 8 }} />
              )}
            </div>
          ))}

          <div style={{ marginTop: 8, marginBottom: 4 }}>
            {tog("Imóvel de ágio (assumir financiamento)", "_agio")}
          </div>
          {form._agio && (
            <div style={{ marginBottom: 8, padding: 12, border: "1px solid var(--border)", borderRadius: 8, background: "var(--bg-soft, #fafafa)" }}>
              <p style={{ margin: "0 0 10px", fontWeight: 500, fontSize: 13, color: "var(--primary-dark)" }}>Dados do ágio</p>
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 160px" }}>{inp("Valor da parcela (R$)", "agioParcela", { type: "number" })}</div>
                <div style={{ flex: "1 1 160px" }}>{inp("Prazo (meses p/ quitar)", "agioPrazo", { type: "number" })}</div>
                <div style={{ flex: "1 1 160px" }}>{inp("Saldo devedor (R$)", "agioSaldoDevedor", { type: "number" })}</div>
              </div>
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 100%" }}>{inp("Balão (interno — não vai pro anúncio: \"Não tem\" ou \"Faltam N balões de R$ X\")", "agioBalao")}</div>
              </div>
              <p style={{ margin: "8px 0 6px", fontSize: 12, color: "var(--text-muted, #666)" }}>Só pra consulta interna (nunca vai pro anúncio):</p>
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 160px" }}>{inp("Juros", "agioJuros")}</div>
                <div style={{ flex: "1 1 160px" }}>{inp("Correção (índice)", "agioCorrecao")}</div>
                <div style={{ flex: "1 1 160px" }}>{inp("Valor já pago (R$)", "agioValorPago", { type: "number" })}</div>
              </div>
              <p style={{ margin: "4px 0 0", fontSize: 14, color: "var(--primary)", fontWeight: 500 }}>
                Valor total (ágio + saldo): {formatBRL((parseFloat(form.preco) || 0) + (parseFloat(form.agioSaldoDevedor) || 0)) || "—"}
              </p>
              <p style={{ margin: "12px 0 6px", fontSize: 12, color: "var(--text-muted, #666)" }}>O extrato do financiamento fica em "Documentos do imóvel", mais abaixo.</p>
            </div>
          )}
        </>)}
        {/* (PEND-32, Luis 15/12 03h17) linha do tempo só de venda, aluguel e valor na mão (este só para o diretor), com data, quem mudou e se subiu ou desceu */}
        {histPrecos && histPrecos.length > 0 && (
          <details style={{ marginTop: 8 }}>
            <summary style={{ fontSize: 12.5, cursor: "pointer", color: "var(--text-soft)" }}>Histórico de preço ({histPrecos.length})</summary>
            <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 12.5 }}>
              {histPrecos.map((h, i) => (
                <li key={i}>{new Date(h.em).toLocaleDateString("pt-BR")} · {h.campo}: {h.antes != null ? formatBRL(h.antes) : "—"} → {h.depois != null ? formatBRL(h.depois) : "—"} {h.mudou === "subiu" ? "▲" : h.mudou === "desceu" ? "▼" : ""} <span style={{ color: "var(--text-muted)" }}>({h.por})</span></li>
              ))}
            </ul>
          </details>
        )}
      </>)}

      {section("Interno — Observações, Documentos e Vídeos (nunca vai pro anúncio, site, portais nem pro atendente)", <>
        <label style={labelStyle}>Observações internas</label>
        <textarea value={form.observacoesInternas || ""} onChange={e => sf("observacoesInternas", e.target.value)} rows={4} placeholder="Condição de comissão do dono (com a frase dele), mínimo aceito, fotos antigas / o que mudou, recado pro corretor" style={{ width: "100%", boxSizing: "border-box", padding: 10, borderRadius: 8, border: "1px solid var(--border, #ddd)", fontSize: 14, fontFamily: "inherit", marginBottom: 12 }} />
        <p style={{ margin: "0 0 6px", fontSize: 12, color: "var(--text-muted, #666)" }}>Documentos do imóvel (matrícula, certidão de uso do solo, IPTU, escritura, contrato, croqui, extrato). Internos — antes de mandar pra comprador, tarjar CPF e endereço:</p>
              {(Array.isArray(form.documentosProprietario) ? form.documentosProprietario : []).map((d, i) => (
                <div key={(d && d.url) || i} style={{ fontSize: 13, marginBottom: 4, display: "flex", gap: 8, alignItems: "center" }}>
                  <span>📎</span><a href={d && d.url} target="_blank" rel="noreferrer" style={{ color: "var(--primary)", wordBreak: "break-all", flex: 1 }}>{(d && d.nome) || "Documento"}</a>
                  <button type="button" onClick={() => { if (window.confirm("Tirar este documento do cadastro?")) sf("documentosProprietario", form.documentosProprietario.filter((_, j) => j !== i)); }} style={{ border: "none", background: "none", color: "#b91c1c", cursor: "pointer", fontSize: 13 }}>tirar</button>
                </div>
              ))}
              <label style={{ display: "inline-block", marginTop: 6, fontSize: 13, color: "var(--primary)", cursor: "pointer" }}>
                + Anexar extrato/documento (PDF ou foto)
                <input type="file" accept="application/pdf,image/*" style={{ display: "none" }} onChange={async e => {
                  const file = e.target.files && e.target.files[0]; e.target.value = ""; if (!file) return;
                  try {
                    const fd = new FormData(); fd.append("file", file); fd.append("upload_preset", CLOUDINARY_PRESET);
                    const tipo = /pdf/i.test(file.type) ? "raw" : "image";
                    const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD}/${tipo}/upload`, { method: "POST", body: fd });
                    const data = await res.json(); if (!data.secure_url) throw new Error("falha no envio");
                    const ehExtrato = window.confirm("É o EXTRATO do financiamento? (OK = extrato: substitui o extrato anterior)");
                    const nome = (ehExtrato ? "Extrato — " : "Documento — ") + new Date().toLocaleDateString("pt-BR") + " (" + file.name + ")";
                    const atuais = Array.isArray(form.documentosProprietario) ? form.documentosProprietario : [];
                    sf("documentosProprietario", [{ nome, url: data.secure_url, em: new Date().toISOString() }, ...atuais.filter(a => !(ehExtrato && /^extrato/i.test(String((a && a.nome) || ""))))]);
                  } catch (err) { alert("Não consegui anexar: " + err.message); }
                }} />
              </label>
        <p style={{ margin: "14px 0 6px", fontSize: 12, color: "var(--text-muted, #666)" }}>Vídeos do imóvel (não vão pros portais; o corretor e o atendente usam no atendimento):</p>
        {(Array.isArray(form.videos) ? form.videos : []).map((v, i) => (
          <div key={(v && v.url) || i} style={{ fontSize: 13, marginBottom: 4, display: "flex", gap: 8, alignItems: "center" }}>
            <span>🎬</span><a href={v && v.url} target="_blank" rel="noreferrer" style={{ color: "var(--primary)", wordBreak: "break-all", flex: 1 }}>{(v && v.nome) || "Vídeo"}</a>
            {["cliente", "corretor"].map(quem => { const k = quem === "cliente" ? "naoEnviarCliente" : "naoEnviarCorretor"; const l = Array.isArray(form[k]) ? form[k] : []; const on = !!(v && l.includes(v.url)); return (
              <label key={quem} style={{ fontSize: 11, whiteSpace: "nowrap", cursor: "pointer", color: on ? "#b91c1c" : "var(--text-muted)" }} title={"Não enviar este vídeo pra " + quem}>
                <input type="checkbox" checked={on} onChange={() => sf(k, on ? l.filter(u => u !== v.url) : [...l, v.url])} style={{ marginRight: 3 }} />não p/ {quem}
              </label>); })}
            <button type="button" onClick={() => { if (window.confirm("Tirar este vídeo do cadastro?")) sf("videos", form.videos.filter((_, j) => j !== i)); }} style={{ border: "none", background: "none", color: "#b91c1c", cursor: "pointer", fontSize: 13 }}>tirar</button>
          </div>
        ))}
        <label style={{ display: "inline-block", marginTop: 6, fontSize: 13, color: "var(--primary)", cursor: "pointer" }}>
          + Anexar vídeo
          <input type="file" accept="video/*" style={{ display: "none" }} onChange={async e => {
            const file = e.target.files && e.target.files[0]; e.target.value = ""; if (!file) return;
            try {
              const fd = new FormData(); fd.append("file", file); fd.append("upload_preset", CLOUDINARY_PRESET);
              const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD}/video/upload`, { method: "POST", body: fd });
              const data = await res.json(); if (!data.secure_url) throw new Error("falha no envio");
              sf("videos", [{ nome: "Vídeo — " + new Date().toLocaleDateString("pt-BR") + " (" + file.name + ")", url: data.secure_url, em: new Date().toISOString() }, ...(Array.isArray(form.videos) ? form.videos : [])]);
            } catch (err) { alert("Não consegui anexar o vídeo: " + err.message); }
          }} />
        </label>
      </>)}

      {/* (PEND-36, Luis 15/12 05h03 e 19/12 01h10) como visitar: onde está a chave e quem acompanha; quem confirma a visita é uma pessoa (o agente usa isto para avisar o Luis com a informação certa) */}
      {section("Visita (interno — nunca no anúncio)", <>
        {sel("Como visitar", "comoVisitar", ["", "Chave com a Inerente", "Chave com o proprietário", "Proprietário mora / acompanha", "Imóvel aberto (portaria ou caseiro libera)", "Fechadura eletrônica (senha com a Inerente)", "Inquilino mora (combinar com ele)"])}
        <label style={labelStyle}>Quem acompanha e detalhes da visita</label>
        <input value={form.comoVisitarObs || ""} onChange={e => sf("comoVisitarObs", e.target.value)} placeholder="Ex.: chave no escritório; dono só à tarde; avisar a portaria com 1 dia" style={inputBase} />
      </>)}

      {section("Documentação (interno — nunca no anúncio)", <>
        <p style={{ margin: "0 0 8px", fontSize: 12, color: "var(--text-soft)" }}>Padrão é ter escritura (não precisa marcar). Marque só a exceção, quando o dono ou o anúncio disserem. Sem escritura, em inventário ou sem habite-se = não aceita financiamento.</p>
        <div style={{ display: "flex", gap: 24, flexWrap: "wrap", marginBottom: 8 }}>
          <label style={togStyle}><input type="checkbox" checked={!!form.semEscritura} onChange={e => { sf("semEscritura", e.target.checked); if (e.target.checked) sf("condicoes", (form.condicoes || []).filter(c => c !== "Financiamento")); }} style={cbStyle} />Não tem escritura</label>
          <label style={togStyle}><input type="checkbox" checked={!!form.emInventario} onChange={e => { sf("emInventario", e.target.checked); if (e.target.checked) sf("condicoes", (form.condicoes || []).filter(c => c !== "Financiamento")); }} style={cbStyle} />Em inventário</label>
          <label style={togStyle}><input type="checkbox" checked={!!form.semHabitese} onChange={e => { sf("semHabitese", e.target.checked); if (e.target.checked) sf("condicoes", (form.condicoes || []).filter(c => c !== "Financiamento")); }} style={cbStyle} />Não tem habite-se</label>
        </div>
        {form.semEscritura && inp("Qual é a situação (ex.: direito de posse)", "escrituraDetalhe", { ph: "Direito de posse" })}
      </>)}

      {section("Descrição", <>
        <div style={{ marginBottom: 12 }}>
          <label style={labelStyle}>Redondezas — o que tem por perto (uma por linha)</label>
          <textarea value={form.redondezas || ""} onChange={e => sf("redondezas", e.target.value)} placeholder={"Ex:\nPerto do Shopping Buriti\nPerto da escola municipal\nPróximo ao supermercado"} rows={3}
            style={{ ...inputBase, resize: "vertical", lineHeight: 1.6 }} />
          <p style={{ fontSize: 11.5, color: "var(--text-muted)", margin: "4px 0 0" }}>Entram como tópicos na descrição gerada.</p>
        </div>
        <div style={{ marginBottom: 8 }}>
          <label style={labelStyle}>Características extras (uma por linha)</label>
          <textarea value={form.extras || ""} onChange={e => sf("extras", e.target.value)} placeholder={"Ex:\nAr condicionado\nPiscina aquecida"} rows={3}
            style={{ ...inputBase, resize: "vertical", lineHeight: 1.6 }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <label style={{ fontSize: 13, color: "var(--text-soft)" }}>Descrição completa (editável)</label>
          <button onClick={() => sf("descricao", gerarDescricao(form, carac))}
            style={{ fontSize: 12, padding: "4px 12px", borderRadius: 7, border: "1px solid var(--primary)", background: "var(--primary-light)", color: "var(--primary)", cursor: "pointer" }}>
            Gerar automaticamente
          </button>
        </div>
        <textarea value={form.descricao || ""} onChange={e => sf("descricao", e.target.value)} placeholder="Clique em 'Gerar automaticamente' ou escreva manualmente..." rows={10}
          style={{ ...inputBase, resize: "vertical", lineHeight: 1.6 }} />
      </>)}

      {section("Fotos", <>
        <input ref={fileRef} type="file" accept="image/*,.jpg,.jpeg,.png,.webp,.gif,.bmp,.heic,.heif,.zip,application/zip,application/x-zip-compressed" multiple onChange={addFotos} style={{ display: "none" }} />
        <button onClick={() => fileRef.current.click()} disabled={uploading}
          style={{ padding: "9px 18px", borderRadius: 8, border: "1px dashed var(--border-soft)", background: uploading ? "var(--bg-muted)" : "var(--bg-input)", color: "var(--text)", cursor: uploading ? "default" : "pointer", fontSize: 13, marginBottom: 12 }}>
          {uploading ? "Enviando fotos..." : "+ Adicionar fotos (ou .zip)"}
        </button>
        {(form.fotos || []).length >= 2 && (
          <button onClick={organizarFotosIA} disabled={organizando || uploading}
            style={{ padding: "9px 18px", borderRadius: 8, border: "1px solid var(--primary)", background: (organizando || uploading) ? "var(--bg-muted)" : "var(--primary-light)", color: "var(--primary)", cursor: (organizando || uploading) ? "default" : "pointer", fontSize: 13, marginBottom: 12, marginLeft: 8 }}>
            {organizando ? "Organizando com IA..." : "✨ Organizar fotos com IA"}
          </button>
        )}
        {organizando && <p style={{ margin: "0 0 12px", fontSize: 11, color: "var(--text-muted)" }}>A IA está olhando as fotos e definindo a melhor ordem (capa + passeio lógico)...</p>}
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12, flexWrap: "wrap" }}>
          <input
            type="text"
            value={urlDrive}
            onChange={e => setUrlDrive(e.target.value)}
            placeholder="🔗 Cole o link da pasta do Google Drive..."
            style={{ ...inputBase, flex: "1 1 260px", fontSize: 13 }}
            disabled={importandoDrive}
          />
          <button
            onClick={importarDrive}
            disabled={importandoDrive || !urlDrive.trim()}
            style={{
              padding: "9px 16px", borderRadius: 8,
              border: "1px solid #4285f4",
              background: importandoDrive || !urlDrive.trim() ? "var(--bg-muted)" : "rgba(66,133,244,0.12)",
              color: importandoDrive || !urlDrive.trim() ? "var(--text-muted)" : "#4285f4",
              cursor: importandoDrive || !urlDrive.trim() ? "default" : "pointer",
              fontSize: 13, fontWeight: 600, whiteSpace: "nowrap"
            }}>
            {importandoDrive ? "Importando..." : "📥 Importar do Drive"}
          </button>
        </div>
        {importandoDrive && <p style={{ margin: "0 0 12px", fontSize: 11, color: "var(--text-muted)" }}>Baixando as fotos do Drive e enviando ao Cloudinary... aguarde.</p>}
        {/* Prévia ampliada da foto */}
        {previaFoto && (
          <div onClick={() => setPreviaFoto(null)}
            style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.88)", zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", cursor: "zoom-out" }}>
            <img src={previaFoto} alt="" style={{ maxWidth: "92vw", maxHeight: "88vh", borderRadius: 12, objectFit: "contain", boxShadow: "0 20px 60px rgba(0,0,0,0.6)" }} />
            <button onClick={() => setPreviaFoto(null)}
              style={{ position: "absolute", top: 16, right: 16, background: "rgba(255,255,255,0.15)", border: "none", color: "#fff", fontSize: 28, cursor: "pointer", borderRadius: "50%", width: 44, height: 44, lineHeight: 1 }}>×</button>
            <p style={{ position: "absolute", bottom: 16, color: "rgba(255,255,255,0.6)", fontSize: 13 }}>Clique em qualquer lugar para fechar</p>
          </div>
        )}
        <FotosGrid fotos={form.fotos || []} onChange={fs => sf("fotos", fs)} onRemove={i => sf("fotos", form.fotos.filter((_, idx) => idx !== i))} onPrevia={setPreviaFoto}
          bloqueio={{ cliente: form.naoEnviarCliente || [], corretor: form.naoEnviarCorretor || [] }}
          onBloqueio={(url, quem) => { const k = quem === "cliente" ? "naoEnviarCliente" : "naoEnviarCorretor"; const l = Array.isArray(form[k]) ? form[k] : []; sf(k, l.includes(url) ? l.filter(u => u !== url) : [...l, url]); }} />
      </>)}

      {id && ehDiretorEfetivo(isAdmin) && section("Avaliação da Inerente (interno: nunca vai para anúncio, site ou atendente)", <>
        <div style={grid2}>
          {inp(isLocacao ? "Aluguel avaliado (R$)" : "Valor avaliado (R$)", "avalValor", { type: "number" })}
          {inp("Preço de fechamento (R$)", "avalFechamento", { type: "number" })}
          {inp("Data da avaliação", "avalData", { type: "date" })}
          {inp("Nº da avaliação", "avalNumero", { ph: "preenchido ao pedir" })}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", margin: "4px 0 6px" }}>
          <button type="button" onClick={pedirAvaliacao} disabled={avaliando}
            style={{ fontSize: 12, padding: "6px 12px", borderRadius: 7, border: "1px solid var(--primary)", background: "var(--primary-light)", color: "var(--primary)", cursor: "pointer" }}>
            {avaliando ? "Aguarde..." : "🧮 Pedir avaliação"}
          </button>
          {form.avalNumero && <button type="button" onClick={trazerAvaliacao} disabled={avaliando}
            style={{ fontSize: 12, padding: "6px 12px", borderRadius: 7, border: "1px solid var(--border)", background: "var(--bg-card)", color: "var(--text)", cursor: "pointer" }}>
            Trazer resultado
          </button>}
          {form.avalNumero && <a href={BACKEND_URL + "/avaliacoes#a" + String(form.avalNumero).replace(/\D/g, "")} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: "var(--primary)" }}>Abrir a avaliação</a>}
        </div>
        <p style={{ margin: "0 0 6px", fontSize: 11.5, color: "var(--text-muted)" }}>Diferente do "Valor de avaliação" dos valores comerciais (o do banco, que calcula a entrada). Valor avaliado = para anunciar; fechamento = o mínimo para fechar negócio.</p>
      </>)}

      {section("Proprietário (visível só para admin) *", <>
        <div style={grid2}>{inp("Nome", "nomeProprietario")}{inpTel("Telefone *", "telefoneProprietario", telProprietarioIntl, setTelProprietarioIntl)}</div>
        {sel("Origem do nome", "nomeProprietarioOrigem", ["", "Dono falou", "Perfil do WhatsApp", "Anúncio do OLX"])}
        {/* (PEND-96, Luis 22/12 15h01) WhatsApp pelo qual o dono foi captado: a conversa com ele (confirmação, carteira) segue por ele */}
        <div style={{ marginBottom: "1rem" }}>
          <label style={labelStyle}>WhatsApp da captação</label>
          <select value={form.canalCaptacao || ""} onChange={e => sf("canalCaptacao", e.target.value)} style={inputBase}>
            <option value="">Não informado (o sistema usa o da primeira conversa; sem conversa, o da Inerente)</option>
            <option value="luis">WhatsApp do Luis</option>
            <option value="inerente">WhatsApp da Inerente</option>
          </select>
        </div>
        {id && ehDiretorEfetivo(isAdmin) && (
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", margin: "4px 0 6px" }}>
            <button type="button" onClick={reiniciarConfirmacao} disabled={reiniciando}
              style={{ fontSize: 12, padding: "6px 12px", borderRadius: 7, border: "1px solid var(--primary)", background: "var(--primary-light)", color: "var(--primary)", cursor: "pointer" }}>
              {reiniciando ? "Reiniciando..." : "🔄 Reiniciar confirmação"}
            </button>
            <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>Use quando o telefone do dono estava errado: apaga a confirmação deste imóvel e o sistema confirma de novo com o número salvo.</span>
          </div>
        )}
        <label style={{ fontSize: 12, color: "var(--text-muted)", display: "block", margin: "10px 0 4px" }}>Outros contatos do dono (até 3 — outro número dele, esposa, filho). Valem como o dono para os agentes.</label>
        <div style={grid2}>{[0, 1, 2].map(n => { const l = form.contatosSecundarios || []; const c = l[n]; return (
          <input key={n} value={(c && (c.telefone || c)) || ""} placeholder={"Contato " + (n + 1)} style={inputBase}
            onChange={e => { const v = e.target.value; const nl = [0, 1, 2].map(k => k === n ? (v ? { ...(typeof l[k] === "object" ? l[k] : {}), telefone: v, por: (l[k] && l[k].por) || "Estoque", quando: (l[k] && l[k].quando) || new Date().toISOString() } : null) : (l[k] || null)); sf("contatosSecundarios", nl.filter(Boolean)); }} />); })}</div>
      </>)}

      {section("Captador(es) *", <>
        {listaCaptadores.length === 0 && listaExternos.length === 0 ? (
          <p style={{ fontSize: 12, color: "var(--text-muted)", margin: "0 0 8px" }}>
            Nenhum captador cadastrado ainda. Adicione no <b>Cadastro de Pessoas</b> com a função Captador, ou registre um externo abaixo.
          </p>
        ) : null}
          <>
            {/* Adicionar captador INTERNO (corretor da casa, com login) */}
            <select
              value=""
              onChange={e => {
                const capId = e.target.value;
                if (!capId) return;
                const jaTem = (form.captadores_detalhes || []).some(c => c.tipo === "interno" && c.id === capId);
                if (jaTem) return;
                const info = listaCaptadores.find(c => c.id === capId);
                const nova = {
                  tipo: "interno",
                  id: capId,
                  nome: info?.nome || "",
                  email: (info?.email || "").toLowerCase(),
                  cpf: String(info?.cpf || "").replace(/\D/g, ""),
                  telefone: info?.telefone || "",
                  pct: 0,
                };
                setForm(p => {
                  const det = [...(p.captadores_detalhes || []), nova];
                  const eq = Math.floor(100 / det.length);
                  det.forEach((c, i) => { c.pct = (i === 0) ? (100 - eq * (det.length - 1)) : eq; });
                  // Se ainda não há dono da edição (ou o atual não está entre os internos), o 1º interno vira dono.
                  const internos = det.filter(c => c.tipo === "interno");
                  const donoCpfAtual = String(p.captadorCpf || "").replace(/\D/g, "");
                  const donoEmailAtual = String(p.captadorEmail || "").toLowerCase();
                  const donoValido = internos.some(c =>
                    (donoCpfAtual && String(c.cpf || "").replace(/\D/g, "") === donoCpfAtual) ||
                    (donoEmailAtual && String(c.email || "").toLowerCase() === donoEmailAtual));
                  const dono = donoValido ? null : internos[0];
                  const captadorCpf = donoValido ? p.captadorCpf : String((dono && dono.cpf) || p.captadorCpf || "").replace(/\D/g, "");
                  const captadorEmail = donoValido ? p.captadorEmail : String((dono && dono.email) || p.captadorEmail || "").toLowerCase();
                  return {
                    ...p,
                    captadores_detalhes: det,
                    captadores_ids: internos.map(c => c.id),
                    nomeCaptador: det.map(c => c.nome).join(", "),
                    captadorCpf,
                    captadorEmail,
                  };
                });
              }}
              style={{ ...inputBase, color: "var(--text-muted)", marginBottom: 8 }}>
              <option value="">+ Adicionar captador interno...</option>
              {listaCaptadores
                .filter(cap => !(form.captadores_detalhes || []).some(c => c.tipo === "interno" && c.id === cap.id))
                .map(cap => (
                  <option key={cap.id} value={cap.id}>{cap.nome}{cap.telefone ? ` — ${cap.telefone}` : ""}</option>
                ))}
            </select>

            {/* Adicionar captador EXTERNO (parceiro de fora, sem login) */}
            <div style={{ marginBottom: 10 }}>
              <select
                value=""
                onChange={e => {
                  const v = e.target.value;
                  if (!v) return;
                  if (v === "__novo__") { setMostrarNovoExterno(true); return; }
                  const jaTem = (form.captadores_detalhes || []).some(c => c.tipo === "externo" && c.externo_id === v);
                  if (jaTem) return;
                  const ext = listaExternos.find(x => x.id === v);
                  const nova = {
                    tipo: "externo",
                    externo_id: v,
                    nome: ext?.nome || "",
                    telefone: ext?.telefone || "",
                    representante: (ext?.criado_por || meuEmailAtual || "").toLowerCase(),
                    pct: 0,
                  };
                  setForm(p => {
                    const det = [...(p.captadores_detalhes || []), nova];
                    const eq = Math.floor(100 / det.length);
                    det.forEach((c, i) => { c.pct = (i === 0) ? (100 - eq * (det.length - 1)) : eq; });
                    return { ...p, captadores_detalhes: det, nomeCaptador: det.map(c => c.nome).join(", ") };
                  });
                }}
                style={{ ...inputBase, color: "var(--text-muted)" }}>
                <option value="">+ Adicionar captador externo...</option>
                <option value="__novo__">➕ Cadastrar novo externo</option>
                {listaExternos
                  .filter(x => !(form.captadores_detalhes || []).some(c => c.tipo === "externo" && c.externo_id === x.id))
                  .map(x => (
                    <option key={x.id} value={x.id}>{x.nome}{x.cpf ? ` — CPF ${x.cpf}` : ""}</option>
                  ))}
              </select>

              {mostrarNovoExterno && (
                <div style={{ marginTop: 8, padding: 12, background: "var(--bg-section)", border: "1px solid var(--border)", borderRadius: 12 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-soft)", marginBottom: 8 }}>Novo captador externo</div>
                  <input placeholder="Nome *" value={novoExterno.nome} onChange={e => setNovoExterno(p => ({ ...p, nome: e.target.value }))} style={{ ...inputBase, marginBottom: 6 }} />
                  <input placeholder="CPF" value={novoExterno.cpf} onChange={e => setNovoExterno(p => ({ ...p, cpf: e.target.value }))} style={{ ...inputBase, marginBottom: 6 }} />
                  <input placeholder="Telefone" value={novoExterno.telefone} onChange={e => setNovoExterno(p => ({ ...p, telefone: e.target.value }))} style={{ ...inputBase, marginBottom: 8 }} />
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" disabled={salvandoExterno} onClick={salvarNovoExterno}
                      style={{ background: "var(--primary)", color: "#fff", border: "none", borderRadius: 8, padding: "8px 16px", fontWeight: 600, cursor: "pointer", fontSize: 13 }}>
                      {salvandoExterno ? "Salvando..." : "Salvar externo"}
                    </button>
                    <button type="button" onClick={() => { setMostrarNovoExterno(false); setNovoExterno({ nome: "", cpf: "", telefone: "" }); }}
                      style={{ background: "none", border: "1px solid var(--border)", borderRadius: 8, padding: "8px 16px", color: "var(--text-soft)", cursor: "pointer", fontSize: 13 }}>
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Captadores selecionados */}
            {(form.captadores_detalhes || []).length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 8 }}>
                {(form.captadores_detalhes || []).map((cap, idx) => {
                  const posso = podeEditarFatia(cap);
                  const chave = cap.tipo === "externo" ? `ext-${cap.externo_id}` : `int-${cap.id}`;
                  return (
                    <div key={chave} style={{ display: "flex", alignItems: "center", gap: 10, background: "var(--bg-card)", borderRadius: 10, padding: "8px 12px", border: "1px solid var(--border-soft)" }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text)", display: "flex", alignItems: "center", gap: 6 }}>
                          {cap.tipo === "interno" && (
                            <span
                              onClick={() => definirDonoEdicao(cap)}
                              title={
                                ehDonoEdicao(cap)
                                  ? "Dono da edição (posse do cadastro)"
                                  : podeTransferirEdicao
                                    ? "Passar o dono da edição para este captador"
                                    : "Só o dono da edição ou diretor/gerente pode transferir"
                              }
                              style={{
                                fontSize: 15, lineHeight: 1,
                                cursor: (podeTransferirEdicao && !ehDonoEdicao(cap)) ? "pointer" : "default",
                                opacity: ehDonoEdicao(cap) ? 1 : (podeTransferirEdicao ? 0.35 : 0.2),
                                userSelect: "none",
                              }}>
                              {ehDonoEdicao(cap) ? "⭐" : "☆"}
                            </span>
                          )}
                          {cap.nome}
                          {cap.tipo === "externo" && <span style={{ fontSize: 11, fontWeight: 500, color: "var(--text-muted)", marginLeft: 6 }}>(externo)</span>}
                        </div>
                        {cap.telefone && (
                          <a href={linkWhats(cap.telefone)} target="_blank" rel="noreferrer"
                            style={{ fontSize: 12, color: "#25D366", textDecoration: "none" }}>
                            💬 {cap.telefone}
                          </a>
                        )}
                        {!posso && <span style={{ fontSize: 10.5, color: "var(--text-muted)", display: "block" }}>🔒 fatia de outro — só o dono ou diretor/gerente altera</span>}
                      </div>
                      {(form.captadores_detalhes || []).length > 1 && (
                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          <input
                            type="number" min="0" max="100" step="1"
                            value={cap.pct}
                            disabled={!posso}
                            onChange={e => {
                              const val = Number(e.target.value) || 0;
                              setForm(p => {
                                const det = [...(p.captadores_detalhes || [])];
                                det[idx] = { ...det[idx], pct: val };
                                return { ...p, captadores_detalhes: det };
                              });
                            }}
                            style={{ ...inputBase, width: 60, textAlign: "center", padding: "4px 6px", opacity: posso ? 1 : 0.55, cursor: posso ? "auto" : "not-allowed", background: posso ? "var(--bg-input)" : "var(--bg-muted)" }}
                          />
                          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>%</span>
                        </div>
                      )}
                      <button
                        type="button"
                        disabled={!posso}
                        title={posso ? "Remover" : "Só o dono ou diretor/gerente pode remover"}
                        onClick={() => {
                          if (!posso) return;
                          setForm(p => {
                            const det = (p.captadores_detalhes || []).filter((_, i) => i !== idx);
                            if (det.length > 0) {
                              const eq = Math.floor(100 / det.length);
                              det.forEach((c, i) => { c.pct = (i === 0) ? (100 - eq * (det.length - 1)) : eq; });
                            }
                            return {
                              ...p,
                              captadores_detalhes: det,
                              captadores_ids: det.filter(c => c.tipo === "interno").map(c => c.id),
                              nomeCaptador: det.map(c => c.nome).join(", "),
                            };
                          });
                        }}
                        style={{ background: "none", border: "none", color: posso ? "var(--text-muted)" : "var(--border)", cursor: posso ? "pointer" : "not-allowed", fontSize: 18, lineHeight: 1, padding: "0 4px" }}>
                        ×
                      </button>
                    </div>
                  );
                })}
                {(form.captadores_detalhes || []).length > 1 && (
                  <div style={{ fontSize: 11, color: "var(--text-muted)", paddingLeft: 4 }}>
                    Total: {somaPct}%
                    {somaPct !== 100 && (
                      <span style={{ color: "#dc2626", marginLeft: 6 }}>⚠ deve somar 100%</span>
                    )}
                  </div>
                )}
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", paddingLeft: 4, marginTop: 2 }}>
                  ⭐ = dono da edição (quem comanda o cadastro). {podeTransferirEdicao ? "Clique na ☆ de um captador interno para passar a posse." : "Só o dono atual ou diretor/gerente transfere."}
                </div>
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, marginTop: 6, paddingLeft: 4, cursor: "pointer" }} title="Imóvel em parceria com corretor de outra imobiliária: a comissão já está dividida, então não vai pro agente Mercado">
                  <input type="checkbox" checked={!!form.corretorMercado} onChange={e => sf("corretorMercado", e.target.checked)} style={cbStyle} />
                  Corretor de mercado <span style={{ fontSize: 11, color: "var(--text-muted)" }}>(parceria com corretor de fora — não vai pro Mercado)</span>
                </label>
              </div>
            )}
          </>
        <div style={{ display: "none" }}>
          {inp("Nome", "nomeCaptador")}
        </div>
      </>)}


      {/* ONDE FOI ANUNCIADO — acordeão, começa recolhido */}
      <div style={{ ...sectionBox, marginBottom: "1.5rem" }}>
        <button type="button" onClick={() => setMostrarCanais(v => !v)}
          style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", background: "none", border: "none", cursor: "pointer", padding: 0 }}>
          <span style={{ fontSize: 16, fontWeight: 600, color: "var(--primary-dark)" }}>Onde foi anunciado <span style={{ fontSize: 12, fontWeight: 400, color: "var(--text-muted)" }}>(opcional)</span></span>
          <span style={{ fontSize: 18, color: "var(--text-muted)" }}>{mostrarCanais ? "▲" : "▼"}</span>
        </button>
        {mostrarCanais && (
          <div style={{ marginTop: 14 }}>
            <p style={{ fontSize: 11, color: "var(--text-muted)", margin: "0 0 10px" }}>
              Marcação de controle interno — onde este imóvel já foi divulgado. {"⚙"} = integração automática via feed XML.
            </p>
            {CANAIS.map(canal => {
              const info = form.anuncios?.[canal];
              const isAuto = CANAIS_AUTO.includes(canal);
              const ligado = isAuto ? (info ? info.ativo !== false : true) : !!(info && info.ativo);
              return (
                <div key={canal} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", flex: 1 }}>
                    <input type="checkbox" checked={ligado} onChange={() => toggleAnuncio(canal)} style={cbStyle} />
                    <span style={{ fontSize: 14 }}>
                      {isAuto && <span style={{ fontSize: 11, color: "var(--primary)", marginRight: 4 }}>{"⚙"}</span>}
                      {canal}
                    </span>
                  </label>
                  {ligado && info?.data && <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{info.data}</span>}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* PUBLICAÇÃO — última decisão: status + onde o imóvel aparece */}
      {blocoPublicacao()}

      <div style={{ display: "flex", gap: 10, marginTop: 8 }}>
        <button onClick={() => navigate(-1)} style={{ flex: 1, padding: "11px 0", borderRadius: 8, border: "1px solid var(--border-soft)", background: "var(--bg-card)", color: "var(--text)", cursor: "pointer", fontSize: 14 }}>Cancelar</button>
        <button onClick={onClickSalvar} disabled={saving || uploading}
          style={{ ...btnPrimary, flex: 2, padding: "11px 0", background: (saving || uploading) ? "#aaa" : "var(--primary)", cursor: (saving || uploading) ? "default" : "pointer", fontSize: 14, fontWeight: 500 }}>
          {saving ? "Salvando..." : uploading ? "Aguarde o upload..." : "Salvar imóvel"}
        </button>
      </div>

      {modalPublicar && modalPublicacao()}
      {modalConfirmar && modalConfirmacao()}
      </div>
      <div className="previa-col" style={{ flex: "0 0 320px", position: "sticky", top: 16, alignSelf: "flex-start", maxWidth: "100%" }}>
        <PreviaQualidade form={form} isLote={isLote} />
      </div>
      </div>)}
      </div>
    </div>
  );
}

const labelStyle = { display: "block", fontSize: 12, fontWeight: 600, color: "var(--text-soft)", marginBottom: 5 };
// Estilos Apple LOCAIS do Form (não afetam outras telas):
const inputBase = { width: "100%", padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border)", fontSize: 14, boxSizing: "border-box", background: "var(--bg-input)", color: "var(--text)", outline: "none", fontFamily: "inherit" };
const sectionBox = { background: "var(--bg-card)", borderRadius: 16, padding: "20px 22px", marginBottom: 14, border: "1px solid var(--border)" };
const togStyle = { display: "flex", alignItems: "center", gap: 8, fontSize: 14, cursor: "pointer", marginBottom: 8, color: "var(--text)" };
const cbStyle = { width: 16, height: 16, accentColor: "var(--primary)" };
const grid2 = { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 };
const backBtn = { display: "flex", alignItems: "center", gap: 6, background: "none", border: "none", fontSize: 15, cursor: "pointer", color: "var(--primary)", fontWeight: 500, padding: 0 };
