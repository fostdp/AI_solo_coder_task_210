const { expect } = require('chai');

function generatePriceChange(currentPrice, volatility) {
  const safeVolatility = Math.min(volatility, 0.1);
  const change = (Math.random() - 0.5) * 2 * safeVolatility * currentPrice;
  const newPrice = currentPrice + change;
  return Math.max(Math.round(newPrice * 100) / 100, 1.0);
}

function calculateNewsImpact(currentPrice, impactPercent) {
  const boundedImpact = Math.min(Math.max(impactPercent, -0.3), 0.3);
  const change = boundedImpact * currentPrice;
  const newPrice = currentPrice + change;
  return Math.max(Math.round(newPrice * 100) / 100, 1.0);
}

describe('股价生成算法测试', () => {
  describe('边界保护测试', () => {
    it('应该确保价格永远不会低于1.0', () => {
      const testCases = [
        { price: 1.0, volatility: 0.2 },
        { price: 1.5, volatility: 0.5 },
        { price: 2.0, volatility: 1.0 },
        { price: 0.5, volatility: 0.1 },
        { price: 1.1, volatility: 0.05 }
      ];

      for (let i = 0; i < 100; i++) {
        testCases.forEach(tc => {
          const result = generatePriceChange(tc.price, tc.volatility);
          expect(result).to.be.at.least(1.0);
        });
      }
    });

    it('应该限制最大波动率为10%', () => {
      const basePrice = 100;
      const maxChange = 10;
      const volatility = 0.5;

      let exceeded = false;
      for (let i = 0; i < 1000; i++) {
        const result = generatePriceChange(basePrice, volatility);
        const actualChange = Math.abs(result - basePrice);
        if (actualChange > maxChange * 1.0001) {
          exceeded = true;
          break;
        }
      }
      expect(exceeded).to.be.false;
    });

    it('应该返回两位小数的价格', () => {
      for (let i = 0; i < 100; i++) {
        const result = generatePriceChange(100, 0.05);
        const decimalPlaces = (result.toString().split('.')[1] || '').length;
        expect(decimalPlaces).to.be.at.most(2);
      }
    });
  });

  describe('极端场景测试', () => {
    it('在极高频率刷新时不应出现负值', () => {
      let price = 100;
      for (let i = 0; i < 10000; i++) {
        price = generatePriceChange(price, 0.1);
        expect(price).to.be.at.least(1.0);
        expect(price).to.be.a('number');
        expect(!isNaN(price)).to.be.true;
      }
    });

    it('连续下跌场景下价格不应跌破1', () => {
      let price = 10;
      const maxIterations = 1000;
      let iterations = 0;
      
      while (iterations < maxIterations) {
        price = generatePriceChange(price, 0.1);
        expect(price).to.be.at.least(1.0);
        iterations++;
      }
    });

    it('极低价格时波动应受到限制', () => {
      const basePrice = 1.0;
      for (let i = 0; i < 100; i++) {
        const result = generatePriceChange(basePrice, 0.1);
        expect(result).to.be.at.least(1.0);
        const change = Math.abs(result - basePrice);
        expect(change).to.be.at.most(0.11);
      }
    });
  });

  describe('新闻事件影响测试', () => {
    it('利好新闻应该限制最大涨幅为30%', () => {
      const basePrice = 100;
      const impact = 0.5;
      const result = calculateNewsImpact(basePrice, impact);
      expect(result).to.be.at.most(130.0);
      expect(result).to.be.at.least(100);
    });

    it('利空新闻应该限制最大跌幅为30%', () => {
      const basePrice = 100;
      const impact = -0.5;
      const result = calculateNewsImpact(basePrice, impact);
      expect(result).to.be.at.least(70.0);
      expect(result).to.be.at.most(100);
    });

    it('极端利空新闻不应导致价格为负', () => {
      const testCases = [
        { price: 10, impact: -0.9 },
        { price: 5, impact: -0.5 },
        { price: 2, impact: -0.6 },
        { price: 1.5, impact: -0.4 }
      ];

      testCases.forEach(tc => {
        const result = calculateNewsImpact(tc.price, tc.impact);
        expect(result).to.be.at.least(1.0);
      });
    });

    it('新闻影响后价格应为两位小数', () => {
      const testImpacts = [0.1, 0.15, -0.1, -0.15, 0.05, -0.05];
      testImpacts.forEach(impact => {
        const result = calculateNewsImpact(100, impact);
        const decimalPlaces = (result.toString().split('.')[1] || '').length;
        expect(decimalPlaces).to.be.at.most(2);
      });
    });
  });

  describe('数学正确性测试', () => {
    it('价格计算不应出现非数字', () => {
      for (let i = 0; i < 100; i++) {
        const result = generatePriceChange(100, 0.05);
        expect(isNaN(result)).to.be.false;
        expect(isFinite(result)).to.be.true;
      }
    });

    it('价格不应为无穷大', () => {
      const result = generatePriceChange(1e6, 0.1);
      expect(isFinite(result)).to.be.true;
    });

    it('正常波动率时价格波动范围合理', () => {
      const basePrice = 100;
      const volatility = 0.05;
      let maxChange = 0;
      
      for (let i = 0; i < 1000; i++) {
        const result = generatePriceChange(basePrice, volatility);
        const change = Math.abs(result - basePrice);
        maxChange = Math.max(maxChange, change);
      }
      
      expect(maxChange).to.be.at.most(6);
    });
  });
});
