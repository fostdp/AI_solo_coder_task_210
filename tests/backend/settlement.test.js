const { expect } = require('chai');

let lastSettlementDate = null;
let settlementRecords = [];

function getTodayString() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function getDateString(dateStr) {
  return dateStr;
}

function hasSettleForDate(dateStr) {
  return settlementRecords.some(r => r.date === dateStr);
}

function checkAndDoDailySettlement(callback, customDate = null) {
  const today = customDate || getTodayString();
  
  if (lastSettlementDate === today) {
    return { settled: false, reason: '内存缓存命中', date: today };
  }
  
  if (hasSettleForDate(today)) {
    lastSettlementDate = today;
    return { settled: false, reason: '数据库记录存在', date: today };
  }
  
  const records = [
    { playerId: 1, totalValue: 110000 },
    { playerId: 2, totalValue: 105000 },
    { playerId: 3, totalValue: 120000 }
  ];
  
  records.forEach(record => {
    settlementRecords.push({
      playerId: record.playerId,
      totalValue: record.totalValue,
      date: today
    });
  });
  
  lastSettlementDate = today;
  
  return { settled: true, reason: '完成结算', date: today, records };
}

function resetSettlementState() {
  lastSettlementDate = null;
  settlementRecords = [];
}

describe('每日结算去重测试', () => {
  beforeEach(() => {
    resetSettlementState();
  });

  describe('日期字符串生成测试', () => {
    it('应该生成正确格式的日期字符串', () => {
      const dateStr = getTodayString();
      
      expect(dateStr).to.match(/^\d{4}-\d{2}-\d{2}$/);
      
      const parts = dateStr.split('-');
      expect(parts.length).to.equal(3);
      expect(parseInt(parts[0])).to.be.above(2000);
      expect(parseInt(parts[1])).to.be.within(1, 12);
      expect(parseInt(parts[2])).to.be.within(1, 31);
    });

    it('月份和日期应该是两位数', () => {
      const dateStr = getTodayString();
      const parts = dateStr.split('-');
      
      expect(parts[1].length).to.equal(2);
      expect(parts[2].length).to.equal(2);
    });
  });

  describe('内存缓存机制测试', () => {
    it('同一天内多次结算应该被内存缓存阻止', () => {
      const date = '2026-05-10';
      
      const result1 = checkAndDoDailySettlement(() => {}, date);
      expect(result1.settled).to.be.true;
      expect(result1.reason).to.equal('完成结算');
      
      const result2 = checkAndDoDailySettlement(() => {}, date);
      expect(result2.settled).to.be.false;
      expect(result2.reason).to.equal('内存缓存命中');
      
      const result3 = checkAndDoDailySettlement(() => {}, date);
      expect(result3.settled).to.be.false;
      expect(result3.reason).to.equal('内存缓存命中');
    });

    it('不同日期应该能正常结算', () => {
      const date1 = '2026-05-10';
      const date2 = '2026-05-11';
      
      const result1 = checkAndDoDailySettlement(() => {}, date1);
      expect(result1.settled).to.be.true;
      
      const result2 = checkAndDoDailySettlement(() => {}, date2);
      expect(result2.settled).to.be.true;
      
      expect(result1.date).to.not.equal(result2.date);
    });

    it('跨天结算应该正确处理', () => {
      const day1 = '2026-05-10';
      const day2 = '2026-05-11';
      const day3 = '2026-05-12';
      
      const result1 = checkAndDoDailySettlement(() => {}, day1);
      expect(result1.settled).to.be.true;
      
      const result2 = checkAndDoDailySettlement(() => {}, day2);
      expect(result2.settled).to.be.true;
      
      const result3 = checkAndDoDailySettlement(() => {}, day3);
      expect(result3.settled).to.be.true;
      
      expect(settlementRecords.length).to.equal(9);
    });
  });

  describe('数据库检查机制测试', () => {
    it('应该检查数据库中是否已存在结算记录', () => {
      const date = '2026-05-10';
      
      settlementRecords.push(
        { playerId: 1, totalValue: 100000, date },
        { playerId: 2, totalValue: 105000, date }
      );
      
      lastSettlementDate = null;
      
      const result = checkAndDoDailySettlement(() => {}, date);
      
      expect(result.settled).to.be.false;
      expect(result.reason).to.equal('数据库记录存在');
    });

    it('服务器重启后应该依赖数据库记录', () => {
      const date = '2026-05-10';
      
      settlementRecords.push(
        { playerId: 1, totalValue: 100000, date },
        { playerId: 2, totalValue: 105000, date }
      );
      
      lastSettlementDate = null;
      
      const result = checkAndDoDailySettlement(() => {}, date);
      expect(result.settled).to.be.false;
      
      const newDay = '2026-05-11';
      const result2 = checkAndDoDailySettlement(() => {}, newDay);
      expect(result2.settled).to.be.true;
    });
  });

  describe('结算记录完整性测试', () => {
    it('单次结算应该为每个玩家生成记录', () => {
      const date = '2026-05-10';
      const initialCount = settlementRecords.length;
      
      const result = checkAndDoDailySettlement(() => {}, date);
      
      expect(result.settled).to.be.true;
      expect(result.records.length).to.equal(3);
      expect(settlementRecords.length).to.equal(initialCount + 3);
    });

    it('每个玩家应该有正确的总资产记录', () => {
      const date = '2026-05-10';
      
      const result = checkAndDoDailySettlement(() => {}, date);
      
      result.records.forEach(record => {
        expect(record).to.have.property('playerId');
        expect(record).to.have.property('totalValue');
        expect(record.totalValue).to.be.a('number');
        expect(record.totalValue).to.be.above(0);
      });
    });

    it('结算记录应该包含正确的日期', () => {
      const date = '2026-05-10';
      
      checkAndDoDailySettlement(() => {}, date);
      
      const dayRecords = settlementRecords.filter(r => r.date === date);
      expect(dayRecords.length).to.equal(3);
      dayRecords.forEach(r => expect(r.date).to.equal(date));
    });
  });

  describe('并发结算测试', () => {
    it('同一秒内多次调用应该只结算一次', () => {
      const date = '2026-05-10';
      const results = [];
      
      for (let i = 0; i < 10; i++) {
        results.push(checkAndDoDailySettlement(() => {}, date));
      }
      
      const settledCount = results.filter(r => r.settled).length;
      const blockedCount = results.filter(r => !r.settled).length;
      
      expect(settledCount).to.equal(1);
      expect(blockedCount).to.equal(9);
      expect(settlementRecords.length).to.equal(3);
    });

    it('跨天那一秒不应该重复结算', () => {
      const day1 = '2026-05-10';
      const day2 = '2026-05-11';
      
      for (let i = 0; i < 5; i++) {
        checkAndDoDailySettlement(() => {}, day1));
      }
      
      for (let i = 0; i < 5; i++) {
        checkAndDoDailySettlement(() => {}, day2));
      }
      
      expect(settlementRecords.length).to.equal(6);
      
      const day1Records = settlementRecords.filter(r => r.date === day1);
      const day2Records = settlementRecords.filter(r => r.date === day2);
      
      expect(day1Records.length).to.equal(3);
      expect(day2Records.length).to.equal(3);
    });

    it('同一日期多次请求不应该翻倍', () => {
      const date = '2026-05-10';
      const initialValue = 3;
      
      checkAndDoDailySettlement(() => {}, date);
      checkAndDoDailySettlement(() => {}, date);
      checkAndDoDailySettlement(() => {}, date);
      
      expect(settlementRecords.length).to.equal(initialValue);
    });
  });

  describe('边界场景测试', () => {
    it('月末到月初的结算应该正确', () => {
      const monthEnd = '2026-05-31';
      const monthStart = '2026-06-01';
      
      const result1 = checkAndDoDailySettlement(() => {}, monthEnd);
      expect(result1.settled).to.be.true;
      
      const result2 = checkAndDoDailySettlement(() => {}, monthStart);
      expect(result2.settled).to.be.true;
    });

    it('年末到年初的结算应该正确', () => {
      const yearEnd = '2026-12-31';
      const yearStart = '2027-01-01';
      
      const result1 = checkAndDoDailySettlement(() => {}, yearEnd);
      expect(result1.settled).to.be.true;
      
      const result2 = checkAndDoDailySettlement(() => {}, yearStart);
      expect(result2.settled).to.be.true;
    });

    it('空日期不应该影响结算', () => {
      const result = checkAndDoDailySettlement(() => {}, null);
      expect(result.settled).to.be.true;
    });
  });

  describe('性能测试', () => {
    it('应该快速检查重复结算', () => {
      const date = '2026-05-10';
      
      const startTime = Date.now();
      
      checkAndDoDailySettlement(() => {}, date);
      
      for (let i = 0; i < 1000; i++) {
        checkAndDoDailySettlement(() => {}, date);
      }
      
      const endTime = Date.now();
      const duration = endTime - startTime;
      
      expect(duration).to.be.below(100);
    });
  });
});
