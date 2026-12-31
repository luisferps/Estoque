// (PEND-90) o ponto da rua só vale no setor do cadastro (caso do lote do Jairo: Rua Emmental, Jardins França, caiu no Urias Magalhães)
import { mesmoSetor, escolherNoSetor } from "./utils";

test("nomes do mesmo setor batem", () => {
  expect(mesmoSetor("Jardins França", "França")).toBe(true);
  expect(mesmoSetor("Setor Bueno", "Bueno")).toBe(true);
  expect(mesmoSetor("Jardim América", "Setor Jardim América")).toBe(true);
});
test("setores diferentes não batem", () => {
  expect(mesmoSetor("Setor Urias Magalhães", "Jardins França")).toBe(false);
  expect(mesmoSetor("Jardim Goiás", "Jardim América")).toBe(false);
});
test("escolhe o resultado do setor do cadastro e nunca o de outro setor", () => {
  const urias = { lat: "-16.63", lon: "-49.27", address: { suburb: "Setor Urias Magalhães" } };
  const franca = { lat: "-16.70", lon: "-49.20", address: { suburb: "Jardins França" } };
  expect(escolherNoSetor([urias, franca], "Jardins França")).toBe(franca);
  expect(escolherNoSetor([urias], "Jardins França")).toBe(null);
});
test("resultado sem setor no mapa ainda serve (não dá pra dizer que é outro)", () => {
  const sem = { lat: "-16.70", lon: "-49.20", address: { road: "Rua Emmental" } };
  const urias = { lat: "-16.63", lon: "-49.27", address: { suburb: "Setor Urias Magalhães" } };
  expect(escolherNoSetor([urias, sem], "Jardins França")).toBe(sem);
});
