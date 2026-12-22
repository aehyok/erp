import { SimulationEngine } from './engine';

// 应用内唯一的模拟引擎实例。场景组件挂载时登记世界，卸载时注销。
export const engine = new SimulationEngine();
