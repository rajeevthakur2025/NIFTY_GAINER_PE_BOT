export interface NiftyConstituent {
  symbol: string;
  name: string;
  sector: string;
  defaultLotSize: number;
  estSpotBase: number;
}

export const NIFTY_500_UNIVERSE: NiftyConstituent[] = [
  { symbol: 'RELIANCE', name: 'Reliance Industries Ltd.', sector: 'Energy', defaultLotSize: 500, estSpotBase: 1300 },
  { symbol: 'TCS', name: 'Tata Consultancy Services Ltd.', sector: 'IT', defaultLotSize: 175, estSpotBase: 3800 },
  { symbol: 'HDFCBANK', name: 'HDFC Bank Ltd.', sector: 'Financials', defaultLotSize: 550, estSpotBase: 1650 },
  { symbol: 'ICICIBANK', name: 'ICICI Bank Ltd.', sector: 'Financials', defaultLotSize: 700, estSpotBase: 1000 },
  { symbol: 'INFY', name: 'Infosys Ltd.', sector: 'IT', defaultLotSize: 400, estSpotBase: 1500 },
  { symbol: 'HINDUNILVR', name: 'Hindustan Unilever Ltd.', sector: 'FMCG', defaultLotSize: 300, estSpotBase: 2450 },
  { symbol: 'ITC', name: 'ITC Ltd.', sector: 'FMCG', defaultLotSize: 1600, estSpotBase: 450 },
  { symbol: 'SBIN', name: 'State Bank of India', sector: 'Financials', defaultLotSize: 750, estSpotBase: 800 },
  { symbol: 'BHARTIARTL', name: 'Bharti Airtel Ltd.', sector: 'Telecom', defaultLotSize: 475, estSpotBase: 1200 },
  { symbol: 'KOTAKBANK', name: 'Kotak Mahindra Bank Ltd.', sector: 'Financials', defaultLotSize: 400, estSpotBase: 1750 },
  { symbol: 'LT', name: 'Larsen & Toubro Ltd.', sector: 'Infrastructure', defaultLotSize: 150, estSpotBase: 3500 },
  { symbol: 'AXISBANK', name: 'Axis Bank Ltd.', sector: 'Financials', defaultLotSize: 625, estSpotBase: 1100 },
  { symbol: 'BAJFINANCE', name: 'Bajaj Finance Ltd.', sector: 'Financials', defaultLotSize: 125, estSpotBase: 7200 },
  { symbol: 'ASIANPAINT', name: 'Asian Paints Ltd.', sector: 'Consumer Durables', defaultLotSize: 200, estSpotBase: 2900 },
  { symbol: 'MARUTI', name: 'Maruti Suzuki India Ltd.', sector: 'Automobile', defaultLotSize: 50, estSpotBase: 10500 },
  { symbol: 'SUNPHARMA', name: 'Sun Pharmaceutical Industries Ltd.', sector: 'Pharma', defaultLotSize: 350, estSpotBase: 1500 },
  { symbol: 'TITAN', name: 'Titan Company Ltd.', sector: 'Consumer Durables', defaultLotSize: 175, estSpotBase: 3400 },
  { symbol: 'ULTRACEMCO', name: 'UltraTech Cement Ltd.', sector: 'Materials', defaultLotSize: 100, estSpotBase: 10000 },
  { symbol: 'WIPRO', name: 'Wipro Ltd.', sector: 'IT', defaultLotSize: 1500, estSpotBase: 550 },
  { symbol: 'POWERGRID', name: 'Power Grid Corporation of India Ltd.', sector: 'Utilities', defaultLotSize: 2000, estSpotBase: 300 },
  { symbol: 'NTPC', name: 'NTPC Ltd.', sector: 'Utilities', defaultLotSize: 1500, estSpotBase: 350 },
  { symbol: 'TECHM', name: 'Tech Mahindra Ltd.', sector: 'IT', defaultLotSize: 600, estSpotBase: 1300 },
  { symbol: 'TATAMOTORS', name: 'Tata Motors Ltd.', sector: 'Automobile', defaultLotSize: 700, estSpotBase: 800 },
  { symbol: 'BAJAJFINSV', name: 'Bajaj Finserv Ltd.', sector: 'Financials', defaultLotSize: 500, estSpotBase: 1650 },
  { symbol: 'HCLTECH', name: 'HCL Technologies Ltd.', sector: 'IT', defaultLotSize: 350, estSpotBase: 1600 },
  { symbol: 'ADANIENT', name: 'Adani Enterprises Ltd.', sector: 'Metals & Mining', defaultLotSize: 300, estSpotBase: 2400 },
  { symbol: 'ADANIPORTS', name: 'Adani Ports and Special Economic Zone Ltd.', sector: 'Services', defaultLotSize: 400, estSpotBase: 1300 },
  { symbol: 'COALINDIA', name: 'Coal India Ltd.', sector: 'Metals & Mining', defaultLotSize: 1400, estSpotBase: 420 },
  { symbol: 'GRASIM', name: 'Grasim Industries Ltd.', sector: 'Materials', defaultLotSize: 250, estSpotBase: 2300 },
  { symbol: 'JSWSTEEL', name: 'JSW Steel Ltd.', sector: 'Metals & Mining', defaultLotSize: 675, estSpotBase: 950 },
  { symbol: 'HINDALCO', name: 'Hindalco Industries Ltd.', sector: 'Metals & Mining', defaultLotSize: 750, estSpotBase: 650 },
  { symbol: 'INDUSINDBK', name: 'IndusInd Bank Ltd.', sector: 'Financials', defaultLotSize: 500, estSpotBase: 1590 },
  { symbol: 'CIPLA', name: 'Cipla Ltd.', sector: 'Pharma', defaultLotSize: 650, estSpotBase: 1450 },
  { symbol: 'DRREDDY', name: 'Dr. Reddy\'s Laboratories Ltd.', sector: 'Pharma', defaultLotSize: 125, estSpotBase: 6500 },
  { symbol: 'EICHERMOT', name: 'Eicher Motors Ltd.', sector: 'Automobile', defaultLotSize: 175, estSpotBase: 4800 },
  { symbol: 'BRITANNIA', name: 'Britannia Industries Ltd.', sector: 'FMCG', defaultLotSize: 200, estSpotBase: 5200 },
  { symbol: 'APOLLOHOSP', name: 'Apollo Hospitals Enterprise Ltd.', sector: 'Healthcare', defaultLotSize: 150, estSpotBase: 6200 },
  { symbol: 'DIVISLAB', name: 'Divi\'s Laboratories Ltd.', sector: 'Pharma', defaultLotSize: 200, estSpotBase: 4100 },
  { symbol: 'HDFCLIFE', name: 'HDFC Life Insurance Company Ltd.', sector: 'Financials', defaultLotSize: 1100, estSpotBase: 650 },
  { symbol: 'SBILIFE', name: 'SBI Life Insurance Company Ltd.', sector: 'Financials', defaultLotSize: 700, estSpotBase: 1450 },
  { symbol: 'HEROMOTOCO', name: 'Hero MotoCorp Ltd.', sector: 'Automobile', defaultLotSize: 150, estSpotBase: 4900 },
  { symbol: 'BPCL', name: 'Bharat Petroleum Corporation Ltd.', sector: 'Energy', defaultLotSize: 1800, estSpotBase: 350 },
  { symbol: 'ONGC', name: 'Oil & Natural Gas Corporation Ltd.', sector: 'Energy', defaultLotSize: 3850, estSpotBase: 280 },
  { symbol: 'TATASTEEL', name: 'Tata Steel Ltd.', sector: 'Metals & Mining', defaultLotSize: 5500, estSpotBase: 150 },
  { symbol: 'BAJAJ-AUTO', name: 'Bajaj Auto Ltd.', sector: 'Automobile', defaultLotSize: 75, estSpotBase: 9200 },
  { symbol: 'M&M', name: 'Mahindra & Mahindra Ltd.', sector: 'Automobile', defaultLotSize: 350, estSpotBase: 2850 },
  { symbol: 'TRENT', name: 'Trent Ltd.', sector: 'Retail', defaultLotSize: 225, estSpotBase: 6100 },
  { symbol: 'SHRIRAMFIN', name: 'Shriram Finance Ltd.', sector: 'Financials', defaultLotSize: 400, estSpotBase: 2900 },
  { symbol: 'BEL', name: 'Bharat Electronics Ltd.', sector: 'Capital Goods', defaultLotSize: 3800, estSpotBase: 290 }
];
