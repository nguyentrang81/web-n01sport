const reception=require('../models/reception.model');
const {id,dateKey,today,httpError}=require('../utils/booking-time');
async function list(req,res){
  let code=typeof req.query.q==='string'?req.query.q.trim():'';
  if(code.startsWith('{')){try{const parsed=JSON.parse(code);if(typeof parsed?.booking==='string')code=parsed.booking.trim();}catch{}}
  if(code&&!/^[A-Za-z0-9_-]{1,32}$/.test(code))throw httpError(422,'Mã booking không hợp lệ.');
  const customer=typeof req.query.khach==='string'?req.query.khach.trim().slice(0,100):'';
  const hasDayParam=typeof req.query.ngay==='string';
  const day=req.query.ngay?dateKey(req.query.ngay):(hasDayParam||customer?'':today());
  const rawSort=typeof req.query.sort==='string'?req.query.sort.trim():'created_desc';
  const sort=['created_desc','created_asc','start_asc','start_desc'].includes(rawSort)?rawSort:'created_desc';
  const data=await reception.list(req.user.id,{code,customer,day,sort});
  if(req.query.format==='json')return res.json({bookings:data.rows});
  return res.render('reception/bookings/index',{pageTitle:'Lễ tân — tra cứu booking',...data,code,customer,day,sort});
}
async function show(req,res){
  const b=await reception.scoped(req.user.id,id(req.params.id));
  if(req.query.format==='json')return res.json({booking:b});
  return res.render('reception/bookings/index',{pageTitle:'Booking '+b.code,rows:[b],facilities:await reception.facilities(req.user.id),code:b.code,customer:'',day:today(),sort:'created_desc'});
}
async function action(req,res){
  const bookingId=id(req.params.id);
  const reason=typeof req.body.reason==='string'?req.body.reason.trim():'';
  if(!reason||reason.length>1000)throw httpError(422,'Nhập lý do từ 1 đến 1.000 ký tự.');
  const actions={'check-in':'CHECKED_IN','vang':'NO_SHOW','hoan-tat':'COMPLETED','dung-som':'stop'};
  if(!Object.hasOwn(actions,req.params.action))throw httpError(404,'Thao tác không tồn tại.');
  try{
    await reception.change(req.user.id,bookingId,actions[req.params.action],reason);
  }catch(err){
    if(err&&err.status===409){
      const hint=req.params.action==='check-in'
        ?'Chưa tới hoặc đã quá khung giờ nhận sân (chỉ được xác nhận nhận sân trong vòng 15 phút trước và sau giờ bắt đầu chơi).'
        :err.message;
      req.setFlash('error',hint);
      return res.redirect(303,'/le-tan/lich-dat/'+bookingId);
    }
    throw err;
  }
  const flashMessages={
    'dung-som':'Đã ghi nhận dừng sớm. Tiền trọn khung và lượt mã được giữ nguyên.',
    'vang':'Đã ghi nhận khách vắng (NO_SHOW).'
  };
  req.setFlash('success',flashMessages[req.params.action]||'Đã cập nhật booking.');
  return res.redirect(303,'/le-tan/lich-dat/'+bookingId);
}
module.exports={list,show,action};
