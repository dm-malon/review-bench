export interface CustomerStat {
  customerId: number;
  name: string;
  orders: number;
  spent: number;
  points: number;
}

export type ActivityLevel = 'idle' | 'low' | 'medium' | 'high' | 'top';

export interface StatsSummary {
  customers: number;
  revenue: number;
  averageOrder: number;
  monthlyPayroll: number;
}
