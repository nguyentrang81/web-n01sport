const reception=require('../models/reception.model');
const {id,dateKey,today,httpError}=require('../utils/booking-time');
async function list(req,res){
  const code=typeof req.query.q==='string'?req.query.q.trim():'';
  if(code&&!/^[A-Za-z0-9_-]{1,32}$/.test(code))throw httpError(422,'Mã booking không hợp lệ.');
  const day=req.query.ngay?dateKey(req.query.ngay):today();
  const data=await reception.list(req.user.id,{code,day});
  if(req.query.format==='json')return res.json({bookings:data.rows});
  return res.render('reception/bookings/index',{pageTitle:'Lễ tân — tra cứu booking',...data,code,day});
}
async function show(req,res){
  const b=await reception.scoped(req.user.id,id(req.params.id));
  if(req.query.format==='json')return res.json({booking:b});
  return res.render('reception/bookings/index',{pageTitle:'Booking '+b.code,rows:[b],facilities:await reception.facilities(req.user.id),code:b.code,day:today()});
}
async function action(req,res){
  const reason=typeof req.body.reason==='string'?req.body.reason.trim():'';
  if(!reason||reason.length>1000)throw httpError(422,'Nhập lý do từ 1 đến 1.000 ký tự.');
  const actions={'check-in':'CHECKED_IN','hoan-tat':'COMPLETED','dung-som':'stop'};
  if(!Object.hasOwn(actions,req.params.action))throw httpError(404,'Thao tác không tồn tại.');
  await reception.change(req.user.id,id(req.params.id),actions[req.params.action],reason);
  req.setFlash('success',req.params.action==='dung-som'?'Đã ghi nhận dừng sớm. Tiền trọn khung và lượt mã được giữ nguyên.':'Đã cập nhật booking.');
  return res.redirect(303,'/le-tan/lich-dat/'+id(req.params.id));
}
module.exports={list,show,action};
