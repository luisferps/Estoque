import { useEffect, useState } from "react";
import { collection, onSnapshot, orderBy, query } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { db, auth } from "../firebase";

// ─── Fonte compartilhada ───
// Uma coleção = UM listener só, dividido por todos os componentes que a usam.
// Antes cada componente abria o seu, e cada listener novo relia a coleção
// inteira no Firestore (abrir a lista, clicar em editar e voltar já custava
// três leituras completas). Era o que estourava a cota diária de leituras.
function criarFonte(montarQuery) {
  let dados = [];
  let carregado = false;
  let unsub = null;
  const inscritos = new Set();

  function avisar() {
    inscritos.forEach((fn) => fn());
  }

  function ligar() {
    if (unsub) return;
    unsub = onSnapshot(
      montarQuery(),
      (snap) => {
        dados = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        carregado = true;
        avisar();
      },
      () => {
        carregado = true;
        avisar();
      }
    );
  }

  return {
    // O listener fica vivo depois que o último componente sai: religar
    // custaria uma releitura da coleção inteira.
    inscrever(fn) {
      ligar();
      inscritos.add(fn);
      return () => {
        inscritos.delete(fn);
      };
    },
    estado() {
      return { dados, carregado };
    },
  };
}

function useFonte(fonte) {
  const [estado, setEstado] = useState(fonte.estado);

  useEffect(() => fonte.inscrever(() => setEstado(fonte.estado())), [fonte]);

  return estado;
}

const fonteImoveis = criarFonte(() =>
  query(collection(db, "imoveis"), orderBy("createdAt", "desc"))
);
const fonteCorretores = criarFonte(() => collection(db, "corretores"));

// ─── Hook que escuta a coleção de imóveis em tempo real ───
export function useImoveis() {
  const { dados, carregado } = useFonte(fonteImoveis);
  return { imoveis: dados, loading: !carregado };
}

// ─── Imóveis para as páginas PÚBLICAS (site, imóvel, galeria) — 10/12/2026 ───
// O site lia a coleção inteira do Firestore a cada visitante (uma leitura por imóvel),
// o que estourava a cota grátis. Agora as páginas públicas pegam a lista pronta do servidor
// (espelho do Estoque, sem dados do proprietário). Se o servidor falhar, volta pro Firestore como antes.
const API_PUBLICO = "https://agentes-de-whatsapp-production.up.railway.app/estoque/publico/imoveis";
let publicoCache = null;
let publicoPromessa = null;
function carregarPublico() {
  if (publicoCache) return Promise.resolve(publicoCache);
  if (!publicoPromessa) {
    publicoPromessa = fetch(API_PUBLICO)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("servidor " + r.status))))
      .then((j) => {
        if (!j || !Array.isArray(j.imoveis) || !j.imoveis.length) throw new Error("lista vazia");
        publicoCache = j.imoveis;
        return publicoCache;
      })
      .catch((e) => {
        publicoPromessa = null;
        throw e;
      });
  }
  return publicoPromessa;
}

export function useImoveisPublicos() {
  const [estado, setEstado] = useState(() =>
    publicoCache ? { imoveis: publicoCache, loading: false } : { imoveis: [], loading: true }
  );
  useEffect(() => {
    let ativo = true;
    let desligar = null;
    if (publicoCache) return undefined;
    // (13/12) servidor reiniciando: tenta de novo (4 s e 12 s) antes de ler o Firestore — cada leitura direta custa um imóvel por visitante
    const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
    carregarPublico()
      .catch(() => espera(4000).then(carregarPublico))
      .catch(() => espera(12000).then(carregarPublico))
      .then((lista) => {
        if (ativo) setEstado({ imoveis: lista, loading: false });
      })
      .catch(() => {
        if (!ativo) return;
        desligar = fonteImoveis.inscrever(() => {
          const e = fonteImoveis.estado();
          if (ativo) setEstado({ imoveis: e.dados, loading: !e.carregado });
        });
        const e = fonteImoveis.estado();
        if (e.carregado) setEstado({ imoveis: e.dados, loading: false });
      });
    return () => {
      ativo = false;
      if (desligar) desligar();
    };
  }, []);
  return estado;
}

// ─── Hook que retorna o usuário autenticado (Firebase Auth) ───
export function useAuthUser() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    return onAuthStateChanged(auth, u => { setUser(u); setLoading(false); });
  }, []);

  return { user, loading };
}

// ─── Hook que escuta a coleção de corretores ───
export function useCorretores() {
  const { dados, carregado } = useFonte(fonteCorretores);
  return { corretores: dados, loading: !carregado };
}

// ─── Hook que escuta a coleção de tipos de imóvel ───
// Se a coleção estiver vazia, retorna os tipos padrão (fallback) pra nada quebrar.
const TIPOS_PADRAO = [
  { nome: "Lote", icone: "📐", comportamento: "terreno", ordem: 0 },
  { nome: "Casa", icone: "🏠", comportamento: "construcao", ordem: 1 },
  { nome: "Apartamento", icone: "🏢", comportamento: "construcao", ordem: 2 },
  { nome: "Área", icone: "🌳", comportamento: "terreno", ordem: 3 },
  { nome: "Galpão", icone: "🏭", comportamento: "simples", ordem: 4 },
];

export function useTipos() {
  const [tipos, setTipos] = useState(TIPOS_PADRAO);
  const [loading, setLoading] = useState(true);
  const [doBanco, setDoBanco] = useState(false);

  useEffect(() => {
    let ativo = true;
    // Fonte única: cadastro central (mesmo do CRM e do WA Scheduler).
    // Lido via endpoint do backend WA, que devolve { tipos: [{id, nome, comportamento, permite_condominio, ...}] }.
    fetch('https://agentes-de-whatsapp-production.up.railway.app/scheduler/tipos-imovel')
      .then(r => r.json())
      .then(data => {
        if (!ativo) return;
        const lista = Array.isArray(data?.tipos) ? data.tipos : [];
        if (lista.length) { setTipos(lista); setDoBanco(true); }
        else { setTipos(TIPOS_PADRAO); setDoBanco(false); }
        setLoading(false);
      })
      .catch(() => { if (ativo) { setTipos(TIPOS_PADRAO); setLoading(false); } });
    return () => { ativo = false; };
  }, []);

  return { tipos, loading, doBanco };
}
