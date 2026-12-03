import { patches, loadPatchList, loadPatch, getPatchInfo, getUnit } from "./data.js"
import { renderPatchOptions } from "./controls.js"
import { attackLabelText, attackLabelNodes } from "./attacknames.js"
import { summarise, summaryGrid } from "./summary.js"

// The page's choices live in the URL hash: #old=2026-10&new=2026-11&age=all&civ=British&seconds=1
const params = new URLSearchParams(location.hash.slice(1))
const oldSelect = document.getElementById("oldPatch")
const newSelect = document.getElementById("newPatch")
const ageSelect = document.getElementById("age")
const gridCiv = document.getElementById("gridCiv")
const gridOpp = document.getElementById("gridOpp")
const gridAge = document.getElementById("gridAge")
const secondsOnly = document.getElementById("secondsOnly")
let typicalUnits = null
// the summary of the patches last picked: {oldPatch, newPatch, changes, missing}
let summary = null

function updateHash(){
  let p = new URLSearchParams({old: oldSelect.value, new: newSelect.value, age: ageSelect.value})
  if (params.get("civ")) { p.set("civ", params.get("civ")) }
  if (secondsOnly.checked) { p.set("seconds", "1") }
  if (gridOpp.value) { p.set("opp", gridOpp.value) }
  p.set("gridAge", gridAge.value)
  history.replaceState(null, "", "#" + p.toString())
}

const unitName = unit => unit.displayName.replace(/^[A-Z]{2,5} /, "")
const hitsChanged = attack => attack.oldShots != attack.newShots

// The changes the age and seconds choices show, with only the attack rows they show
function shownChanges(){
  let age = ageSelect.value
  return summary.changes
    .filter(d => age == "all" || d.age == age)
    .map(d => Object.assign({}, d, {attacks: d.attacks.filter(a => secondsOnly.checked || hitsChanged(a))}))
    .filter(d => d.attacks.length)
}

function countGains(changes){
  let attacks = changes.flatMap(d => d.attacks)
  return {better: attacks.filter(a => a.gain > 0).length, worse: attacks.filter(a => a.gain < 0).length}
}

function groupBy(rows, key){
  let groups = new Map()
  rows.forEach(d => groups.has(key(d)) ? groups.get(key(d)).push(d) : groups.set(key(d), [d]))
  return groups
}

function cell(tr, content, className){
  let td = tr.insertCell()
  if (content instanceof Node) { td.append(content) } else { td.textContent = content ?? "" }
  if (className) { td.className = className }
  return td
}

function headRow(table, heads){
  let tr = table.createTHead().insertRow()
  heads.forEach(function(h){
    let th = document.createElement("th")
    th.textContent = h
    tr.append(th)
  })
}

function gainCells(tr, counts){
  cell(tr, counts.better || "", "center gain-better")
  cell(tr, counts.worse || "", "center gain-worse")
  let net = counts.better - counts.worse
  cell(tr, net > 0 ? "+" + net : net || "", "center")
}

function renderByCiv(changes){
  let table = document.getElementById("byCiv")
  table.replaceChildren()
  headRow(table, ["Civ", "Better", "Worse", "Net"])
  let byCiv = groupBy(changes, d => d.civ)
  let body = table.createTBody()
  Object.keys(typicalUnits).forEach(function(civ){
    let tr = body.insertRow()
    if (civ == params.get("civ")) { tr.className = "selected" }
    let a = document.createElement("a")
    a.href = "#"
    a.textContent = civ
    a.addEventListener("click", function(event){
      event.preventDefault()
      params.set("civ", civ)
      gridCiv.value = civ
      render()
      document.getElementById("civDetail").scrollIntoView()
    })
    cell(tr, a, "left-align")
    gainCells(tr, countGains(byCiv.get(civ) || []))
  })
}

// A link opening the matchup in the calculator, with the units' age techs switched on
function calculatorLink(change, patch, text){
  let p = new URLSearchParams()
  let sides = [["left", change.civ, change.unit, change.techs], ["right", change.oppCiv, change.oppUnit, change.oppTechs]]
  sides.forEach(function([side, civ, unit, techs]){
    p.set(side + "Patch", patch.name)
    p.set(side + "Civ", civ)
    p.set(side + "Unit", unit.name)
    if (techs.length) { p.set(side + "Cards", techs.map(d => d.name).join(",")) }
  })
  let a = document.createElement("a")
  a.href = "index.html#" + p.toString()
  a.target = "_blank"
  a.textContent = text
  return a
}

const formatSeconds = d => (Math.round(d * 100) / 100) + "s"
const round2 = d => Math.round(d * 100) / 100
// damage bonuses are multipliers and resists fractions
const formatValue = (name, d) => name == "bonus" ? "×" + round2(d) : name == "resist" ? Math.round(d * 100) + "%" : round2(d)

function changeTable(changes){
  let table = document.createElement("table")
  table.className = "changes"
  headRow(table, ["Age", "Your unit", "", "Their unit", "Attack", "Hits to kill", "Time to kill", "Why", "Calculator"])
  let body = table.createTBody()
  changes.forEach(function(change){
    change.attacks.forEach(function(attack){
      let tr = body.insertRow()
      tr.className = attack.gain > 0 ? "gain-better" : "gain-worse"
      cell(tr, change.age, "center")
      cell(tr, unitName(change.unit), "left-align")
      cell(tr, change.attacking ? "attacks" : "attacked by", "center")
      cell(tr, unitName(change.oppUnit), "left-align")
      cell(tr, attackLabelText(attack, change.attacks), "left-align")
      cell(tr, attack.oldShots == attack.newShots ? attack.newShots : attack.oldShots + " → " + attack.newShots, "center")
      cell(tr, formatSeconds(attack.oldSeconds) + " → " + formatSeconds(attack.newSeconds), "center")
      cell(tr, attack.causes.map(([name, o, n]) => name + " " + formatValue(name, o) + " → " + formatValue(name, n)).join(", "), "left-align")
      let links = document.createElement("span")
      links.append(calculatorLink(change, summary.oldPatch, "old"), " ", calculatorLink(change, summary.newPatch, "new"))
      cell(tr, links, "center")
    })
  })
  return table
}

function renderCivDetail(changes){
  let detail = document.getElementById("civDetail")
  detail.replaceChildren()
  let civ = params.get("civ")
  if (!civ || !(civ in typicalUnits)) { return }
  let mine = changes.filter(d => d.civ == civ)

  let h2 = document.createElement("h2")
  h2.textContent = civ
  let units = document.createElement("p")
  units.className = "summary-intro"
  units.textContent = "Typical units, from the age they're made in: " +
    Object.entries(typicalUnits[civ]).map(function([name, age]){
      let unit = getUnit(summary.newPatch, name) || getUnit(summary.oldPatch, name)
      return (unit ? unitName(unit) : name) + " (" + age + ")"
    }).join(", ")

  // by unit
  let unitTable = document.createElement("table")
  headRow(unitTable, ["Unit", "Better", "Worse", "Net"])
  let unitBody = unitTable.createTBody()
  groupBy(mine, d => unitName(d.unit)).forEach(function(rows, name){
    let tr = unitBody.insertRow()
    cell(tr, name, "left-align")
    gainCells(tr, countGains(rows))
  })

  let h3 = document.createElement("h3")
  h3.textContent = "By opponent"
  detail.append(h2, units, unitTable, h3)
  if (!mine.length) {
    detail.append("No breakpoint changes.")
    return
  }

  // by opponent civ, the most changed first
  let byOpp = Array.from(groupBy(mine, d => d.oppCiv))
  byOpp.sort((a, b) => b[1].flatMap(d => d.attacks).length - a[1].flatMap(d => d.attacks).length)
  byOpp.forEach(function([oppCiv, rows]){
    let counts = countGains(rows)
    let section = document.createElement("details")
    let summaryLine = document.createElement("summary")
    summaryLine.append("vs " + oppCiv + " — ")
    let better = document.createElement("span")
    better.className = "gain-better-text"
    better.textContent = counts.better + " better"
    let worse = document.createElement("span")
    worse.className = "gain-worse-text"
    worse.textContent = counts.worse + " worse"
    summaryLine.append(better, ", ", worse)
    section.append(summaryLine, changeTable(rows))
    detail.append(section)
  })
}

// The % change in a breakpoint row's time to kill, and the cell's colour: green when it helps the row civ
// (gain +1 for its own attack getting faster, -1 for the opponent's), red when it hurts, full strength at 30%
function triangle(div, times, gain, description){
  let span = document.createElement("span")
  div.append(span)
  if (!times.old || !times.new){
    div.style.backgroundColor = "#ddd"
    span.textContent = times.new ? "new" : ""
    div.title = description + (times.new ? ": new attack, " + times.new.full_shots_required + " hits " + formatSeconds(times.new.seconds_required) : "")
    return
  }
  let change = times.new.seconds_required / times.old.seconds_required - 1
  let benefit = -gain * change
  let strength = Math.min(Math.abs(benefit) / 0.3, 1)
  let [r, g, b] = benefit > 0 ? [42, 157, 58] : [200, 40, 40]
  let mix = (c, base) => Math.round(base + (c - base) * strength)
  div.style.backgroundColor = Math.abs(change) < 1e-9 ? "" : "rgb(" + mix(r, 238) + "," + mix(g, 238) + "," + mix(b, 238) + ")"
  span.textContent = Math.abs(change) < 1e-9 ? "" : (change > 0 ? "+" : "") + Math.round(change * 100) + "%"
  if (times.old.full_shots_required != times.new.full_shots_required) { div.classList.add("breakpoint") }
  div.title = description + ": " + times.old.full_shots_required + " → " + times.new.full_shots_required + " hits, " +
    formatSeconds(times.old.seconds_required) + " → " + formatSeconds(times.new.seconds_required)
}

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
  if (!gridCiv.value || !gridOpp.value) { return }
  let {rows, cols, cells} = summaryGrid(summary.oldPatch, summary.newPatch, typicalUnits, gridCiv.value, gridOpp.value, Number(gridAge.value))
  let attackNodes = line => attackLabelNodes(line.attack, line.attacks)

  // column heads: their units, then each unit's attacks
  let thead = table.createTHead()
  let unitRow = thead.insertRow()
  let attackRow = thead.insertRow()
  let corner = document.createElement("th")
  corner.colSpan = 2
  corner.rowSpan = 2
  corner.textContent = gridCiv.value + " ↓ vs " + gridOpp.value + " →"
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
    cols.forEach(function(col, j){
      let td = tr.insertCell()
      td.className = "tri-cell"
      let attack = document.createElement("div")
      attack.className = "tri tri-attack"
      let defend = document.createElement("div")
      defend.className = "tri tri-defend"
      td.append(attack, defend)
      let rowName = unitName(row.unit) + " " + attackLabelText(row.attack, row.attacks)
      let colName = unitName(col.unit) + " " + attackLabelText(col.attack, col.attacks)
      triangle(attack, cells[i][j].attack, 1, rowName + " kills " + unitName(col.unit))
      triangle(defend, cells[i][j].attackedBy, -1, colName + " kills " + unitName(row.unit))
    })
  })
}

function render(){
  updateHash()
  if (!summary) { return }
  renderGrid()
  let changes = shownChanges()
  renderByCiv(changes)
  renderCivDetail(changes)
}

function recompute(){
  let status = document.getElementById("status")
  status.textContent = "Comparing..."
  let names = [oldSelect.value, newSelect.value]
  Promise.all(names.map(loadPatch)).then(function([oldPatch, newPatch]){
    // a newer pick wins
    if (oldSelect.value != names[0] || newSelect.value != names[1]) { return }
    let result = summarise(oldPatch, newPatch, typicalUnits)
    summary = Object.assign({oldPatch, newPatch}, result)
    status.textContent = oldPatch.name == newPatch.name ? "Pick two different patches." : ""
    let missing = document.getElementById("missing")
    missing.textContent = result.missing.length ? "Typical units not in a patch, left out: " +
      result.missing.map(d => d.civ + " " + d.unit + " (" + d.patch + ")").join(", ") : ""
    render()
  })
}

Promise.all([loadPatchList(), fetch("data/typical_units.json").then(r => r.json())]).then(function([, typical]){
  typicalUnits = typical
  renderPatchOptions(oldSelect, patches)
  renderPatchOptions(newSelect, patches)
  // the newest two patches by default
  newSelect.value = getPatchInfo(params.get("new")) ? params.get("new") : patches[0].name
  oldSelect.value = getPatchInfo(params.get("old")) ? params.get("old") : (patches[1] || patches[0]).name
  if (["all", "2", "3"].includes(params.get("age"))) { ageSelect.value = params.get("age") }
  secondsOnly.checked = params.get("seconds") == "1"
  oldSelect.addEventListener("change", recompute)
  newSelect.addEventListener("change", recompute)
  ;[gridCiv, gridOpp].forEach(function(select){
    select.replaceChildren(...Object.keys(typicalUnits).map(civ => new Option(civ, civ)))
  })
  gridCiv.value = params.get("civ") in typicalUnits ? params.get("civ") : Object.keys(typicalUnits)[0]
  gridOpp.value = params.get("opp") in typicalUnits ? params.get("opp") : Object.keys(typicalUnits)[1]
  if (["2", "3"].includes(params.get("gridAge"))) { gridAge.value = params.get("gridAge") }
  gridCiv.addEventListener("change", function(){ params.set("civ", gridCiv.value); render() })
  gridOpp.addEventListener("change", render)
  gridAge.addEventListener("change", render)
  ageSelect.addEventListener("change", render)
  secondsOnly.addEventListener("change", render)
  recompute()
})
