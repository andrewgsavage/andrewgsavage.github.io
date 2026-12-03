import { getUnit, getCiv, unitDisplayTags } from "./data.js"
import { gatherUnitTechs, isAge0Tech } from "./techs.js"
import { calcUnitStats } from "./stats.js"
import { calcBreakpoints } from "./combat.js"
import { labelAttacks } from "./attacknames.js"
import { hiddenAttackNames } from "./config.js"

// Breakpoint changes between two patches for the units each civ typically makes (data/typical_units.json:
// civ -> {unit name: the earliest age it's made in}), at the ages summarised, without cards or auras

export const summaryAges = [2, 3]

// The unit's own upgrades (Veteran, Disciplined, ...) target it by name; upgrades to a whole class of units
// (arsenal techs and the like) are left out, as they're optional
function isUnitUpgrade(tech, unit){
  let upgrade = tech.flags.includes("UpgradeTech") || tech.flags.includes("Shadow")
  return upgrade && tech.effects.some(effect => effect.targets.includes(unit.name))
}

// The techs a civ's unit has at an age: its civ's starting techs and its own upgrades up to that age
export function ageTechs(patch, civ, unit, age){
  return gatherUnitTechs(patch, unit).filter(tech => civ.techs.includes(tech.name) &&
    (isAge0Tech(tech) || isUnitUpgrade(tech, unit) && tech.age <= age))
}

// A side as calcBreakpoints takes it, plus what it's made of: {civ, unit, age, techs, stats, tags},
// or null when the patch doesn't have the civ or unit
function makeSide(patch, civName, unitName, age){
  let civ = getCiv(patch, civName)
  let unit = getUnit(patch, unitName)
  if (!civ || !unit) { return null }
  let techs = ageTechs(patch, civ, unit, age)
  return {civ, unit, age, techs, stats: calcUnitStats(patch, unit, techs, {hitpoints: 0, attack: 0}), tags: unitDisplayTags(unit)}
}

// What moved between an attack's old and new breakpoint rows, as [name, old, new]
const causeFields = [['damage', 'damage'], ['damagebonus', 'bonus'], ['resists', 'resist'], ['hitpoints', 'HP'], ['rof', 'ROF']]
function causes(oldRow, newRow){
  return causeFields.filter(([field]) => Math.abs(oldRow[field] - newRow[field]) > 1e-9)
    .map(([field, name]) => [name, oldRow[field], newRow[field]])
}

// The attacker's attacks whose hits or seconds to kill the defender differ between the patches,
// merged where they changed alike: [{attackNames, label, stances, oldShots, newShots, oldSeconds, newSeconds, causes}]
function compareAttacks(oldAttacker, oldDefender, newAttacker, newDefender){
  let oldRows = new Map(calcBreakpoints(oldAttacker, oldDefender).map(d => [d.attackName, d]))
  let changes = new Map()
  calcBreakpoints(newAttacker, newDefender).forEach(function(newRow){
    let oldRow = oldRows.get(newRow.attackName)
    // attacks added or removed by the patch aren't breakpoint changes
    if (!oldRow) { return }
    let change = {
      oldShots: oldRow.full_shots_required, newShots: newRow.full_shots_required,
      oldSeconds: oldRow.seconds_required, newSeconds: newRow.seconds_required,
      causes: causes(oldRow, newRow),
    }
    if (change.oldShots == change.newShots && Math.abs(change.oldSeconds - change.newSeconds) < 1e-9) { return }
    let key = JSON.stringify(change)
    if (changes.has(key)) {
      changes.get(key).attackNames.push(newRow.attackName)
    } else {
      changes.set(key, Object.assign({attackNames: [newRow.attackName]}, change))
    }
  })
  return labelAttacks(Array.from(changes.values()))
}

// Fewer hits to kill is better for the attacker; with the same hits, fewer seconds
function attackerGain(change){
  if (change.newShots != change.oldShots) { return Math.sign(change.oldShots - change.newShots) }
  return Math.sign(change.oldSeconds - change.newSeconds)
}

// Every breakpoint change between oldPatch and newPatch among the typical units, from each civ's point of view.
// Returns {changes, missing}:
//  changes: [{civ, oppCiv, age, unit, oppUnit, attacking, attacks, techs, oppTechs}], one per typical unit pair,
//   age and direction with a change; attacking says whether civ's unit is the attacker; each of attacks has
//   gain +1 when the change helps civ (its attack now kills faster, or the opponent's now kills slower), -1 when it hurts;
//   techs and oppTechs are the new patch's techs the two units have at that age
//  missing: [{civ, unit, patch}] typical units one of the patches doesn't have
export function summarise(oldPatch, newPatch, typicalUnits){
  let missing = []
  // sides[civ][unit][age] = {old, new}
  let sides = {}
  Object.entries(typicalUnits).forEach(function([civ, units]){
    sides[civ] = {}
    Object.entries(units).forEach(function([unit, firstAge]){
      let byAge = {}
      summaryAges.filter(age => age >= firstAge).forEach(function(age){
        let pair = {old: makeSide(oldPatch, civ, unit, age), new: makeSide(newPatch, civ, unit, age)}
        if (pair.old && pair.new) { byAge[age] = pair }
      })
      ;[oldPatch, newPatch].forEach(function(patch){
        if (!getUnit(patch, unit) || !getCiv(patch, civ)) { missing.push({civ, unit, patch: patch.label}) }
      })
      sides[civ][unit] = byAge
    })
  })

  let changes = []
  let civs = Object.keys(sides)
  civs.forEach(function(civ){
    civs.forEach(function(oppCiv){
      summaryAges.forEach(function(age){
        Object.entries(sides[civ]).forEach(function([unit, byAge]){
          let mine = byAge[age]
          if (!mine) { return }
          Object.entries(sides[oppCiv]).forEach(function([oppUnit, oppByAge]){
            let theirs = oppByAge[age]
            if (!theirs) { return }
            ;[true, false].forEach(function(attacking){
              let [attacker, defender] = attacking ? [mine, theirs] : [theirs, mine]
              let attacks = compareAttacks(attacker.old, defender.old, attacker.new, defender.new)
              if (!attacks.length) { return }
              attacks.forEach(d => d.gain = attacking ? attackerGain(d) : -attackerGain(d))
              changes.push({civ, oppCiv, age, unit: mine.new.unit, oppUnit: theirs.new.unit, attacking, attacks,
                techs: mine.new.techs, oppTechs: theirs.new.techs})
            })
          })
        })
      })
    })
  })
  return {changes, missing}
}

// A unit's attacks the breakpoint tables time (see calcBreakpoints), merged where every value is the same,
// e.g. a musketeer's stance copies of its ranged attack: [{attackNames, label, stances}]
export function attackGroups(side){
  let groups = new Map()
  new Set(side.stats.filter(d => d['attackName']).map(d => d['attackName'])).forEach(function(name){
    if (hiddenAttackNames.includes(name)) { return }
    let rows = side.stats.filter(d => d['attackName'] == name)
    if (!rows.some(d => d['tag'] == 'damage') || !rows.some(d => d['tag'] == 'rof')) { return }
    let key = JSON.stringify(rows.map(d => [d['tag'], d['type'], d['damagetype'], d['modifiedValue']]).sort())
    if (groups.has(key)) { groups.get(key).attackNames.push(name) } else { groups.set(key, {attackNames: [name]}) }
  })
  return labelAttacks(Array.from(groups.values()))
}

// How long the attack takes to kill the defender in each patch: {old, new} breakpoint rows; old is
// undefined when the old patch's unit doesn't have the attack
function timeToKill(attacker, defender, attackName){
  let find = (a, d) => calcBreakpoints(a, d).find(row => row.attackName == attackName)
  return {old: find(attacker.old, defender.old), new: find(attacker.new, defender.new)}
}

// The grid of civ's typical units' attacks (rows) against oppCiv's (columns) at an age.
// Returns {rows, cols, cells}: rows and cols are [{unit, attack, attacks}] (attack: an attackGroups entry,
// attacks: the unit's attack groups); cells[i][j] = {attack, attackedBy}, each {old, new} breakpoint rows:
// attack is row i's attack killing column j's unit, attackedBy column j's attack killing row i's unit
export function summaryGrid(oldPatch, newPatch, typicalUnits, civ, oppCiv, age){
  let sidesOf = c => Object.entries(typicalUnits[c] || {})
    .filter(([, firstAge]) => firstAge <= age)
    .map(([unit]) => ({old: makeSide(oldPatch, c, unit, age), new: makeSide(newPatch, c, unit, age)}))
    .filter(pair => pair.old && pair.new)
  let lines = pairs => pairs.flatMap(function(pair){
    let attacks = attackGroups(pair.new)
    return attacks.map(attack => ({pair, unit: pair.new.unit, attack, attacks}))
  })
  let rows = lines(sidesOf(civ))
  let cols = lines(sidesOf(oppCiv))
  let cells = rows.map(row => cols.map(col => ({
    attack: timeToKill(row.pair, col.pair, row.attack.attackNames[0]),
    attackedBy: timeToKill(col.pair, row.pair, col.attack.attackNames[0]),
  })))
  return {rows, cols, cells}
}
