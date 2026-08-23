const { makeRuleHandler } = require('../lib/rule-handler');

module.exports = makeRuleHandler({
  ruleTable: 'word_formation_rules',
  exampleTable: 'word_formation_examples',
  fkColumn: 'rule_id',
  entityType: 'wordFormation',
  entityLabel: 'Aturan Pembentukan Kata',
  hasType: true
});
