import { patches, loadPatchList, loadPatch, getPatchInfo, getUnit, getCiv, unitDisplayTags } from "./data.js"
import { renderPatchOptions } from "./controls.js"
import { gatherUnitTechs, groupUnitTechs } from "./techs.js"
import { calcUnitStats, getStat } from "./stats.js"
import { calcBreakpoints, calcLancaster } from "./combat.js"
import { renderCards } from "./render.js"
import { attackLabelText, attackLabelNodes } from "./attacknames.js"
import { ageTechs, attackGroups } from "./summary.js"

// One civ's typical units (data/typical_units.json) against another's at an age, with techs picked as in the
// calculator: hits to kill each way in every cell, coloured by who wins the trade for its cost

// The page's choices live in the URL hash: #patch=2026-11&age=3&civ=British&opp=French&civCards=...&oppCards=...
const params = new URLSearchParams(location.hash.slice(1))
const patchSelect = document.getElementById("patch")
const ageSelect = document.getElementById("age")
// the two civs: rows (cards in .cards.left) and columns (.cards.right)
const sides = {
  civ: {select: document.getElementById("civ"), cardSide: "left", active: new Set()},
  opp: {select: document.getElementById("opp"), cardSide: "right", active: new Set()},
}
let typicalUnits = null
let patch = null

function updateHash(){
  let p = new URLSearchParams({patch: patchSelect.value, age: ageSelect.value})
  Object.entries(sides).forEach(function([key, side]){
    p.set(key, side.select.value)
    p.set(key + "Cards", Array.from(side.active).join(","))
  })
  history.replaceState(null, "", "#" + p.toString())
}

const age = () => Number(ageSelect.value)

// The civ's typical units the patch has, made by the chosen age
function units(civName){
  return Object.entries(typicalUnits[civName] || {})
    .filter(([, firstAge]) => firstAge <= age())
    .map(([name]) => getUnit(patch, name))
    .filter(d => d)
}

// Every tech that affects one of the units, in techtree order
function unionTechs(unitList){
  let names = new Set(unitList.flatMap(unit => gatherUnitTechs(patch, unit).map(d => d.name)))
  return patch.techs.filter(tech => names.has(tech.name))
}

// The civ's starting techs and each unit's own upgrades up to the age
function presetCards(civName){
  let civ = getCiv(patch, civName)
  return new Set(units(civName).flatMap(unit => ageTechs(patch, civ, unit, age()).map(d => d.name)))
}

function resetCards(side){
  side.active = presetCards(side.select.value)
}

function renderSideCards(side){
  let civ = getCiv(patch, side.select.value)
  let groups = groupUnitTechs(unionTechs(units(civ.name)), civ.techs)
  // only cards the civ shows can be on
  let shown = new Set(groups.flat().map(d => d.name))
  side.active = new Set(Array.from(side.active).filter(name => shown.has(name)))
  renderCards(side.cardSide, groups, name => side.active.has(name), function(name, on){
    if (on) { side.active.add(name) } else { side.active.delete(name) }
    render()
  })
}

// A side as calcBreakpoints takes it, with the civ's switched-on techs that affect the unit
function makeSide(civName, unit, active){
  let techs = gatherUnitTechs(patch, unit).filter(d => active.has(d.name))
  return {unit, stats: calcUnitStats(patch, unit, techs, {hitpoints: 0, attack: 0}), tags: unitDisplayTags(unit)}
}

// Each unit's attack groups as grid lines: [{side, unit, attack, attacks}]
function lines(key){
  let side = sides[key]
  return units(side.select.value).flatMap(function(unit){
    let s = makeSide(side.select.value, unit, side.active)
    let attacks = attackGroups(s)
    return attacks.map(attack => ({side: s, unit, attack, attacks}))
  })
}

const unitName = unit => unit.displayName.replace(/^[A-Z]{2,5} /, "")
const formatSeconds = d => isFinite(d) ? (Math.round(d * 100) / 100) + "s" : "never"
const formatHits = d => isFinite(d) ? d : "∞"

// ColorBrewer RdBu, red to blue, as the calculator's cross table
const rdBu = ["#67001f", "#b2182b", "#d6604d", "#f4a582", "#fddbc7", "#f7f7f7", "#d1e5f0", "#92c5de", "#4393c3", "#2166ac", "#053061"]
function interpolateRdBu(t){
  let x = Math.min(Math.max(t, 0), 1) * (rdBu.length - 1)
  let i = Math.min(Math.floor(x), rdBu.length - 2)
  let from = parseInt(rdBu[i].slice(1), 16), to = parseInt(rdBu[i + 1].slice(1), 16)
  let channel = shift => Math.round(((from >> shift) & 255) * (i + 1 - x) + ((to >> shift) & 255) * (x - i))
  return "rgb(" + channel(16) + "," + channel(8) + "," + channel(0) + ")"
}
// log scale from 0.5 (red) to 2 (blue); the ends are dark, so their numbers turn white
const ratioPosition = ratio => Math.log(ratio / 0.5) / Math.log(4)

// A grid head's unit portrait, where the game has one, and name
function unitHead(unit){
  let name = document.createElement("span")
  name.className = "unit-name"
  name.textContent = unitName(unit)
  if (!unit.icon) { return [name] }
  let img = document.createElement("img")
  img.className = "unit-portrait"
  img.src = unit.icon
  img.alt = ""
  return [img, name]
}

function renderGrid(){
  let table = document.getElementById("grid")
  table.replaceChildren()
  let rows = lines("civ")
  let cols = lines("opp")
  let attackNodes = line => attackLabelNodes(line.attack, line.attacks)
  let breakpoint = (attacker, defender) =>
    calcBreakpoints(attacker.side, defender.side).find(d => d.attackName == attacker.attack.attackNames[0])

  // column heads: their units, then each unit's attacks
  let thead = table.createTHead()
  let unitRow = thead.insertRow()
  let attackRow = thead.insertRow()
  let corner = document.createElement("th")
  corner.colSpan = 2
  corner.rowSpan = 2
  corner.textContent = sides.civ.select.value + " ↓ vs " + sides.opp.select.value + " →"
  unitRow.append(corner)
  cols.forEach(function(col, j){
    if (j == 0 || cols[j - 1].unit != col.unit){
      let th = document.createElement("th")
      th.className = "unit-head"
      th.colSpan = col.attacks.length
      th.append(...unitHead(col.unit))
      unitRow.append(th)
    }
    let th = document.createElement("th")
    th.className = "attack-head"
    th.append(...attackNodes(col))
    attackRow.append(th)
  })

  let body = table.createTBody()
  rows.forEach(function(row, i){
    let tr = body.insertRow()
    if (i == 0 || rows[i - 1].unit != row.unit){
      tr.className = "unit-start"
      let th = document.createElement("th")
      th.rowSpan = row.attacks.length
      th.className = "left-align unit-row-head"
      th.append(...unitHead(row.unit))
      tr.append(th)
    }
    let th = document.createElement("th")
    th.className = "left-align attack-row-head"
    th.append(...attackNodes(row))
    tr.append(th)
    cols.forEach(function(col){
      let attack = breakpoint(row, col)
      let attackedBy = breakpoint(col, row)
      let rowCost = getStat(row.side.stats, "TotalCost")
      let colCost = getStat(col.side.stats, "TotalCost")
      let [{ratios: [ratio]}] = calcLancaster([attack], [attackedBy], rowCost, colCost)

      let td = tr.insertCell()
      td.className = "tri-cell"
      // neither can hurt the other where it's NaN
      if (!isNaN(ratio)){
        let t = Math.min(Math.max(ratioPosition(ratio), 0), 1)
        td.style.backgroundColor = interpolateRdBu(t)
        if (t < 0.15 || t > 0.85) { td.classList.add("dark") }
      }
      let top = document.createElement("span")
      top.className = "hits hits-attack"
      top.textContent = formatHits(attack.full_shots_required)
      let bottom = document.createElement("span")
      bottom.className = "hits hits-defend"
      bottom.textContent = formatHits(attackedBy.full_shots_required)
      td.append(top, bottom)

      let rowName = unitName(row.unit) + " " + attackLabelText(row.attack, row.attacks)
      let colName = unitName(col.unit) + " " + attackLabelText(col.attack, col.attacks)
      let winner = ratio >= 1 ? unitName(row.unit) : unitName(col.unit)
      let factor = ratio >= 1 ? ratio : 1 / ratio
      td.title = rowName + " kills " + unitName(col.unit) + ": " + formatHits(attack.full_shots_required) + " hits, " + formatSeconds(attack.seconds_required) + "\n" +
        colName + " kills " + unitName(row.unit) + ": " + formatHits(attackedBy.full_shots_required) + " hits, " + formatSeconds(attackedBy.seconds_required) + "\n" +
        (isNaN(ratio) ? "Neither can hurt the other" : isFinite(factor) ? winner + " wins the trade " + (Math.round(factor * 100) / 100) + "× for its cost" : winner + " can't be hurt back")
    })
  })
}

function render(){
  updateHash()
  if (!patch) { return }
  renderGrid()
}

// Redraws both civs' cards, first switching them to the age's techs when reset is set
function renderAll(reset){
  Object.values(sides).forEach(function(side){
    if (reset) { resetCards(side) }
    renderSideCards(side)
  })
  render()
}

function selectPatch(name){
  let status = document.getElementById("status")
  status.textContent = "Loading..."
  loadPatch(name).then(function(loaded){
    // a newer pick wins
    if (patchSelect.value != name) { return }
    patch = loaded
    status.textContent = ""
    renderAll(false)
  })
}

Promise.all([loadPatchList(), fetch("data/typical_units.json").then(r => r.json())]).then(function([, typical]){
  typicalUnits = typical
  renderPatchOptions(patchSelect, patches)
  patchSelect.value = getPatchInfo(params.get("patch")) ? params.get("patch") : patches[0].name
  if (["1", "2", "3", "4"].includes(params.get("age"))) { ageSelect.value = params.get("age") }
  let civs = Object.keys(typicalUnits)
  Object.entries(sides).forEach(function([key, side], i){
    side.select.replaceChildren(...civs.map(civ => new Option(civ, civ)))
    side.select.value = params.get(key) in typicalUnits ? params.get(key) : civs[i]
    side.cardsFromLink = params.has(key + "Cards") ? new Set(params.get(key + "Cards").split(",").filter(d => d)) : null
    side.select.addEventListener("change", function(){
      if (!patch) { return }
      resetCards(side)
      renderSideCards(side)
      render()
    })
  })
  patchSelect.addEventListener("change", () => selectPatch(patchSelect.value))
  ageSelect.addEventListener("change", () => patch && renderAll(true))

  let name = patchSelect.value
  loadPatch(name).then(function(loaded){
    patch = loaded
    // a link's cards, otherwise the age's techs
    Object.values(sides).forEach(side => side.active = side.cardsFromLink || presetCards(side.select.value))
    renderAll(false)
    if (patchSelect.value != name) { selectPatch(patchSelect.value) }
  })
})
