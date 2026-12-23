#!/usr/bin/env node
// Calibra el modelo 'decay' contra el anterior con walk-forward y guarda solo métricas (sin datos crudos).
//
//   node scripts/calibrate.js --input scripts/data/historial.csv --output docs/backtest-decay.json
//   Admite también --from y --to (YYYY-MM-DD, VET).
const fs = require('fs');
const path = require('path');
const engine = require('../public/prediction.js');
const { parseArgs, runBacktest } = require('./backtest.js');

const HALF_LIVES = [14, 21, 30, 45];
const THRESHOLDS = [0.10, 0.12, 0.13, 0.16, 0.20];

// Condiciones del ROADMAP (2.5) para activar 'decay'.
function checkCriteria(baseline, candidate) {
    const brierGain = 1 - candidate.brier / baseline.brier;
    const hitRateChange = candidate.hitRate - baseline.hitRate;
    const falseAlarmChange = candidate.falseAlarmRate - baseline.falseAlarmRate;
    return {
        brierGain: Number(brierGain.toFixed(4)),
        hitRateChange: Number(hitRateChange.toFixed(4)),
        falseAlarmChange: Number(falseAlarmChange.toFixed(4)),
        passes: brierGain >= 0.05 && hitRateChange >= -0.02 && falseAlarmChange <= 0.03,
    };
}

function calibrate(args) {
    const run = overrides => runBacktest({ ...args, window: null, halfLife: null, ...overrides });
    const baseline = run({ mode: 'fixed84', threshold: engine.RISK_THRESHOLDS.fixed84 });
    const active = run({ mode: 'decay', threshold: engine.RISK_THRESHOLDS.decay });
    const grid = HALF_LIVES.flatMap(halfLife => THRESHOLDS.map(threshold => ({
        halfLife, threshold, ...run({ mode: 'decay', halfLife, threshold }).metrics,
    })));
    return {
        generatedAt: active.generatedAt,
        period: active.period,
        input: active.input,
        baseline: baseline.metrics,
        active: { halfLife: engine.DECAY_HALF_LIFE_DAYS, threshold: engine.RISK_THRESHOLDS.decay, ...active.metrics },
        criteria: checkCriteria(baseline.metrics, active.metrics),
        grid,
    };
}

function main(argv) {
    const args = parseArgs(argv);
    const report = calibrate(args);
    const { grid, ...summary } = report;
    console.log(JSON.stringify(summary, null, 2));
    console.table(grid);
    if (args.output) {
        fs.mkdirSync(path.dirname(args.output), { recursive: true });
        fs.writeFileSync(args.output, JSON.stringify(report, null, 2) + '\n');
    }
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { calibrate, checkCriteria };
