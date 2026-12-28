import assert from "node:assert";
import { buildDepts, deptOf, matches, niceName } from "../js/depts.js";
const cats = [{ id: "e", name: "ENXOVAL" }, { id: "v", name: "VESTIDO" }, { id: "m", name: "MOVEIS" }, { id: "b", name: "BERÇOS", parent: "m" }, { id: "x", name: "BRINQUEDOS" }];
const p = (name, cat) => ({ id: name, name, cat });
assert.equal(niceName("SAIDA MATERNIDADE"), "Saída maternidade");
assert.equal(niceName("BERÇO OLLIE BRANCO"), "Berço Ollie branco");
assert.equal(niceName("Kit da Ana Clara"), "Kit da Ana Clara");
assert.equal(deptOf(p("SAÍDA MATERNIDADE ROSA", "e"), cats).key, "saidas");
assert.equal(deptOf(p("MACACAO BEBÊ", "e"), cats).key, "roupas");
assert.equal(deptOf(p("BERÇO LUNA", "b"), cats).key, "moveis"); // subcategoria segue a categoria principal
assert.equal(deptOf(p("Garrafinha Buba", "a"), [{ id: "a", name: "ALIMENTAÇÃO" }]).key, "alimentacao");
const ds = buildDepts([p("BOLA", "x"), p("MANTA", "e"), p("VESTIDO A", "v"), p("SOLTO", "")], cats);
assert.deepEqual(ds.map((d) => d.name), ["Roupas", "Brinquedos", "Enxoval", "Outros"]); // categoria nova entra sozinha
assert.ok(matches(p("BERÇO THEO ROSA", "m"), "rosa berco"));
assert.ok(!matches(p("BERÇO THEO ROSA", "m"), "berco azul"));
console.log("OK   departamentos, nomes e busca");
