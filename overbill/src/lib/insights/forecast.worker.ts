import { forecastSpend, type MonthlyBill } from "./montecarlo";

self.onmessage = (e: MessageEvent<MonthlyBill[]>) => self.postMessage(forecastSpend(e.data));
