// Fictional inputs. Merely loading this template must never invoke a model.
import {validateExecution} from './execution-evidence.mjs';
const input={currency:'CNY',items:[{name:'desk',quantity:12,unitPrice:245},{name:'chair',quantity:12,unitPrice:165}],goodsDiscountPercent:5,deliveryFee:180,budget:5000,note:'Fictional sample. Discount applies to goods only; delivery is not discounted. Prices already include applicable taxes.'};
export const DEMOS=[{
 id:'procurement',title:'演示：采购报价核算与独立评审',
 goal:'根据输入采购资料核算预算。价格和数量均为虚构演示数据，不是采购建议。先读取工作台提供的执行证据，提出者只输出合法 JSON，包含 goodsSubtotal、discount、delivery、total、remaining、withinBudget。评审者逐项核对数值、折扣仅用于商品、运费不打折、金额不超过预算，并引用实际执行证据编号。不要联网或查找真实报价。',
 criteria:'商品小计 goodsSubtotal = 4920，折扣 discount = 246\n运费 delivery = 180，不参加折扣\n应付 total = 4854，预算剩余 remaining = 146，withinBudget = true\n成果为合法 JSON，包含全部六个字段',
 references:'样例含12张桌子，每张245元；12把椅子，每把165元。商品合计打95折，另收180元运费。预算5000元。价格已含税，无其他费用。数据为虚构。',
 mode:'pipeline',maxCalls:2,maxRounds:1,maxDiscussionRounds:0,timeoutMinutes:5,requestTimeoutSeconds:120,maxOutputTokens:4096,maxTotalTokens:100000,allowWrite:false,
 inputFiles:[{name:'procurement.json',content:JSON.stringify(input,null,2)}],
 executionTools:[{type:'file',title:'读取虚构采购输入',fileId:'file-1'},
 {type:'calculate',title:'计算折后总价和运费',expression:'(12*245+12*165)*95/100+180'},
 {type:'calculate',title:'计算预算剩余',expression:'5000-((12*245+12*165)*95/100+180)'},
 {type:'assert',title:'逐项核对 JSON 成果',target:'artifact',checks:Object.entries({goodsSubtotal:4920,discount:246,delivery:180,total:4854,remaining:146,withinBudget:true}).map(([path,expected])=>({path,op:'equals',expected}))}],
}].map(demo=>({...demo,...validateExecution(demo)}));
