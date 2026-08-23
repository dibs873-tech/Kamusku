const { makeRuleHandler } = require('../lib/rule-handler');

module.exports = makeRuleHandler({
  ruleTable: 'grammar_rules',
  exampleTable: 'grammar_examples',
  fkColumn: 'rule_id',
  entityType: 'grammar',
  entityLabel: 'Aturan Tata Bahasa',
  hasType: false
});
